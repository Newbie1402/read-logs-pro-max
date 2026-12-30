package server

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"readlogs/internal/config"
	"readlogs/internal/dozzle"
	"readlogs/internal/logs"
)

// liveFeed: luồng log realtime từ Dozzle, ghi nối vào 1 file tạm; session đọc/tìm
// trên file đó bằng đúng code đã dùng cho log MinIO.
type liveFeed struct {
	name     string // tên container người dùng chọn
	path     string
	cancel   context.CancelFunc
	lastSeen atomic.Int64 // unix giây của lần UI hỏi gần nhất
	mu       sync.Mutex
	status   string                      // "đang stream N container" hoặc lỗi gần nhất
	ix       *logs.FileIndex             // index gần nhất — lần sau chỉ quét phần mới
	cts      map[string]dozzle.Container // container đang stream, theo ID
	stats    map[string]dozzle.Stat      // số đo mới nhất của từng container
	statAt   time.Time
}

func (f *liveFeed) setContainers(cts []dozzle.Container) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.cts, f.stats = map[string]dozzle.Container{}, map[string]dozzle.Stat{}
	for _, c := range cts {
		f.cts[c.ID] = c
	}
}

func (f *liveFeed) addStat(s dozzle.Stat) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.cts[s.ID]; ok {
		f.stats[s.ID] = s
		f.statAt = time.Now()
	}
}

// usage cộng CPU/RAM các replica; nil khi chưa có hoặc số đo đã cũ. Gọi khi đang giữ f.mu.
func (f *liveFeed) usage() map[string]float64 {
	if len(f.stats) == 0 || time.Since(f.statAt) > 15*time.Second {
		return nil
	}
	var cpu, mem, cpuLimit, memLimit float64
	cpuFree, memFree := false, false // có replica không giới hạn → tổng không có giới hạn
	for id, s := range f.stats {
		c := f.cts[id]
		cpu += s.CPU
		mem += s.MemoryUsage
		cpuLimit += c.CPULimit
		memLimit += c.MemoryLimit
		cpuFree = cpuFree || c.CPULimit <= 0
		memFree = memFree || c.MemoryLimit <= 0
	}
	if cpuFree {
		cpuLimit = 0
	}
	if memFree {
		memLimit = 0
	}
	return map[string]float64{"cpu": cpu, "cpuLimit": cpuLimit, "memoryUsage": mem, "memoryLimit": memLimit}
}

var longHex = regexp.MustCompile(`[0-9a-f]{12,}`)

// imageTag rút phiên bản từ tên image: "ghcr.io/x/app:v1.8.62-8690c25d21ed…" → "v1.8.62-8690c25".
func imageTag(image string) string {
	ref, digest, _ := strings.Cut(image, "@")
	tag := ref[strings.LastIndex(ref, "/")+1:] // dấu ":" trước "/" là cổng của registry
	if _, t, ok := strings.Cut(tag, ":"); ok {
		tag = t
	} else if digest != "" {
		tag = digest
	}
	return longHex.ReplaceAllStringFunc(tag, func(h string) string { return h[:7] })
}

// versions: phiên bản và tên image đầy đủ của các replica, bỏ trùng. Gọi khi đang giữ f.mu.
func (f *liveFeed) versions() (tags, images string) {
	var ts, is []string
	for _, c := range f.cts {
		if c.Image != "" {
			ts, is = append(ts, imageTag(c.Image)), append(is, c.Image)
		}
	}
	slices.Sort(ts)
	slices.Sort(is)
	return strings.Join(slices.Compact(ts), " + "), strings.Join(slices.Compact(is), "\n")
}

func (f *liveFeed) setStatus(s string) {
	f.mu.Lock()
	f.status = s
	f.mu.Unlock()
}

func (a *App) dozzleClient() (*dozzle.Client, error) {
	if a.cfg.DozzleURL == "" {
		return nil, fmt.Errorf("chưa cấu hình URL Dozzle — vào Cài đặt")
	}
	return dozzle.New(a.cfg.DozzleURL, a.cfg.DozzleUser, a.cfg.DozzlePass), nil
}

// matchContainers: container đang chạy có tên trùng khớp; không có thì lấy tên chứa chuỗi
// (gồm cả các replica của 1 service swarm).
func matchContainers(all []dozzle.Container, name string) []dozzle.Container {
	var exact, partial []dozzle.Container
	n := strings.ToLower(name)
	for _, c := range all {
		if c.State != "running" {
			continue
		}
		cn := strings.ToLower(c.Name)
		if cn == n {
			exact = append(exact, c)
		} else if strings.Contains(cn, n) {
			partial = append(partial, c)
		}
	}
	if len(exact) > 0 {
		return exact
	}
	return partial
}

func (a *App) handleLiveContainers(w http.ResponseWriter, r *http.Request) {
	c, err := a.dozzleClient()
	if err != nil {
		fail(w, 400, err)
		return
	}
	if err := c.Login(r.Context()); err != nil {
		fail(w, 502, err)
		return
	}
	all, err := c.Containers(r.Context())
	if err != nil {
		fail(w, 502, err)
		return
	}
	// Dozzle chỉ trả container user này được phép xem; task swarm gộp về tên service
	// để chọn 1 lần là xem mọi replica và vẫn bám được sau redeploy (ID task đổi).
	seen := map[string]bool{}
	names := []string{}
	for _, ct := range all {
		n := swarmTask.ReplaceAllString(ct.Name, "$1")
		if ct.State == "running" && !seen[n] {
			seen[n] = true
			names = append(names, n)
		}
	}
	sort.Strings(names)
	writeJSON(w, 200, map[string]any{"containers": names, "current": a.cfg.DozzleCt})
}

var (
	unsafeName = regexp.MustCompile(`[^\w.-]+`)
	swarmTask  = regexp.MustCompile(`^(.+)\.\d+\.[a-z0-9]{25}$`) // service.slot.taskID
)

func (a *App) handleLiveStart(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Container string `json:"container"`
		Minutes   int    `json:"minutes"`
	}
	if !readBody(w, r, &body) {
		return
	}
	name := strings.TrimSpace(firstNonEmpty(body.Container, a.cfg.DozzleCt))
	if name == "" {
		fail(w, 400, fmt.Errorf("chưa chọn container"))
		return
	}
	if body.Minutes <= 0 || body.Minutes > 24*60 {
		body.Minutes = 90 // MinIO chậm ~1 tiếng → mặc định lấy lùi 90 phút cho chồng lên
	}
	c, err := a.dozzleClient()
	if err != nil {
		fail(w, 400, err)
		return
	}
	if err := c.Login(r.Context()); err != nil {
		fail(w, 502, err)
		return
	}
	all, err := c.Containers(r.Context())
	if err != nil {
		fail(w, 502, err)
		return
	}
	if len(matchContainers(all, name)) == 0 {
		fail(w, 404, fmt.Errorf("không thấy container đang chạy nào tên chứa %q", name))
		return
	}
	if name != a.cfg.DozzleCt {
		_ = a.cfg.Save(map[string]string{config.KeyDozzleCt: name})
		a.cfg.DozzleCt = name
	}

	dir := filepath.Join(a.store().Root, "live")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		fail(w, 500, err)
		return
	}
	path := filepath.Join(dir, fmt.Sprintf("%s-%d.log", unsafeName.ReplaceAllString(name, "_"), time.Now().UnixNano()))
	file, err := os.Create(path)
	if err != nil {
		fail(w, 500, err)
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	feed := &liveFeed{name: name, path: path, cancel: cancel, status: "đang kết nối…"}
	feed.lastSeen.Store(time.Now().Unix())

	ix, err := logs.BuildIndex(path)
	if err != nil {
		cancel()
		file.Close()
		os.Remove(path)
		fail(w, 500, err)
		return
	}
	sid := a.putSession(liveSession("", ix, name))
	a.mu.Lock()
	a.lives[sid] = feed
	a.mu.Unlock()

	go a.runLive(ctx, sid, feed, c, file, time.Now().Add(-time.Duration(body.Minutes)*time.Minute))
	writeJSON(w, 200, map[string]any{"sessionId": sid})
}

func liveSession(id string, ix *logs.FileIndex, name string) *logs.Session {
	s := logs.NewSession(id, []*logs.FileIndex{ix}, []logs.FileMeta{{
		Key: "live:" + name, Name: name, Date: "live", Entries: ix.Entries, Size: ix.Size,
	}})
	s.TotalBytes = ix.Size
	return s
}

// runLive giữ stream cho tới khi UI đóng (không hỏi quá 2 phút). Container redeploy
// đổi ID → dò lại theo tên và nối tiếp từ mốc thời gian cuối cùng.
func (a *App) runLive(ctx context.Context, sid string, feed *liveFeed, c *dozzle.Client, file *os.File, since time.Time) {
	defer func() {
		file.Close()
		os.Remove(feed.path)
		a.mu.Lock()
		delete(a.lives, sid)
		delete(a.sessions, sid)
		a.mu.Unlock()
		log.Printf("[live] dừng stream %s", feed.name)
	}()
	go func() { // tự dừng khi tab đã đóng
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if time.Since(time.Unix(feed.lastSeen.Load(), 0)) > 2*time.Minute {
					feed.cancel()
				}
			}
		}
	}()

	var wmu sync.Mutex
	dedup := newLineDedup(20000)
	var last atomic.Int64
	last.Store(since.UnixNano())
	for ctx.Err() == nil {
		from := time.Unix(0, last.Load())
		all, err := c.Containers(ctx)
		cts := matchContainers(all, feed.name)
		if err == nil && len(cts) == 0 {
			err = fmt.Errorf("container %q không chạy", feed.name)
		}
		if err != nil {
			feed.setStatus("lỗi: " + err.Error() + " — thử lại sau 5s")
			select {
			case <-ctx.Done():
			case <-time.After(5 * time.Second):
			}
			continue
		}
		feed.setStatus(fmt.Sprintf("đang stream %d container", len(cts)))
		log.Printf("[live] stream %s (%d container) từ %s", feed.name, len(cts), from.Format(time.RFC3339))
		sctx, scancel := context.WithCancel(ctx)
		feed.setContainers(cts)
		go func() { // CPU/RAM chỉ để theo dõi: lỗi thì thử lại, không ảnh hưởng luồng log
			for sctx.Err() == nil {
				_ = c.Stats(sctx, feed.addStat)
				select {
				case <-sctx.Done():
				case <-time.After(5 * time.Second):
				}
			}
		}()
		var wg sync.WaitGroup
		for _, ct := range cts {
			wg.Add(1)
			go func(ct dozzle.Container) {
				defer wg.Done()
				defer scancel() // 1 container dừng (redeploy) → dò lại cả nhóm
				write := func(l dozzle.Line) {
					wmu.Lock()
					if out := dedup.filter(strings.TrimRight(l.Text, "\r\n")); out != "" {
						_, _ = file.WriteString(out + "\n")
					}
					wmu.Unlock()
					if n := l.TS.UnixNano(); n > last.Load() {
						last.Store(n)
					}
				}
				// Stream bắt đầu từ "bây giờ"; khoảng [from, now) lấy song song bằng History.
				// Dòng live tới trong lúc đó được giữ lại, ghi sau phần lịch sử để giữ thứ tự.
				now := time.Now()
				var hmu sync.Mutex
				var pending []dozzle.Line
				histDone := false
				var histEnd time.Time
				go func() {
					err := c.History(sctx, ct, from, now, func(l dozzle.Line) {
						write(l)
						histEnd = l.TS
					})
					if err != nil && err != dozzle.ErrNoHistory && sctx.Err() == nil {
						feed.setStatus("lỗi lấy log cũ: " + err.Error())
					}
					hmu.Lock()
					defer hmu.Unlock()
					for _, l := range pending {
						if l.TS.After(histEnd) {
							write(l)
						}
					}
					pending, histDone = nil, true
				}()
				err := c.Stream(sctx, ct, now, func(l dozzle.Line) {
					hmu.Lock()
					defer hmu.Unlock()
					if histDone {
						write(l)
					} else {
						pending = append(pending, l)
					}
				})
				if err != nil {
					feed.setStatus("lỗi: " + err.Error())
				}
			}(ct)
		}
		wg.Wait()
		scancel()
		// shortcut: nối lại từ dòng cuối +1ns, nhiều replica lệch giờ có thể mất vài dòng giữa 2 lần nối — đủ cho việc xem log
		last.Add(1)
		select {
		case <-ctx.Done():
		case <-time.After(2 * time.Second):
		}
	}
}

// refreshLive: dựng lại index của file live (file đang lớn dần) và thay session cùng ID.
func (a *App) refreshLive(id string) (*logs.Session, *liveFeed) {
	a.mu.Lock()
	feed := a.lives[id]
	a.mu.Unlock()
	if feed == nil {
		return a.getSession(id), nil
	}
	feed.lastSeen.Store(time.Now().Unix())
	feed.mu.Lock()
	var ix *logs.FileIndex
	var err error
	if feed.ix != nil {
		ix, err = logs.GrowIndex(feed.ix)
	} else {
		ix, err = logs.BuildIndex(feed.path)
	}
	if err == nil {
		feed.ix = ix
	}
	feed.mu.Unlock()
	if err != nil {
		return a.getSession(id), feed
	}
	s := liveSession(id, ix, feed.name)
	a.mu.Lock()
	if _, ok := a.sessions[id]; ok || a.lives[id] != nil {
		a.sessions[id] = s
	}
	a.mu.Unlock()
	return s, feed
}

func (a *App) stopLive(id string) {
	a.mu.Lock()
	feed := a.lives[id]
	a.mu.Unlock()
	if feed != nil {
		feed.cancel()
	}
}

// lineDedup bỏ dòng header (timestamp ms + thread) đã ghi, kèm các dòng tiếp nối của nó.
// Dozzle gom dòng thành group nên 2 khoảng History liền nhau có thể cùng trả 1 dòng.
type lineDedup struct {
	seen map[string]struct{}
	ring []string
	pos  int
	skip bool // header gần nhất là bản trùng → bỏ cả dòng tiếp nối
}

func newLineDedup(n int) *lineDedup {
	return &lineDedup{seen: make(map[string]struct{}, n), ring: make([]string, n)}
}

func (d *lineDedup) filter(text string) string {
	var keep []string
	for _, line := range strings.Split(text, "\n") {
		if logs.IsStart(line) {
			_, d.skip = d.seen[line]
			if !d.skip {
				if old := d.ring[d.pos]; old != "" {
					delete(d.seen, old)
				}
				d.ring[d.pos] = line
				d.pos = (d.pos + 1) % len(d.ring)
				d.seen[line] = struct{}{}
			}
		}
		if !d.skip {
			keep = append(keep, line)
		}
	}
	return strings.Join(keep, "\n")
}
