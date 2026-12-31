package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"runtime/debug"
	"sync"
	"time"

	"readlogs/internal/s3x"
	"readlogs/internal/store"
)

const (
	loadWorkers  = 8 // số archive tải song song
	loadAttempts = 3 // số lần thử mỗi archive khi lỗi mạng
)

var retryDelay = time.Second // nhân theo số lần đã thử; test rút ngắn

// Job: tiến trình tải + giải nén 1 loạt archive. Đọc/ghi các trường đều phải giữ App.mu.
type Job struct {
	ID         string   `json:"id"`
	Status     string   `json:"status"` // running|done|error|canceled
	Phase      string   `json:"phase"`  // download|index
	Total      int      `json:"total"`
	Done       int      `json:"done"`
	BytesTotal int64    `json:"bytesTotal"`
	BytesDone  int64    `json:"bytesDone"`
	Current    string   `json:"current"`
	Errors     []string `json:"errors"`
	SessionID  string   `json:"sessionId,omitempty"`
	cancel     context.CancelFunc
	startedAt  time.Time
}

type loadRequest struct {
	Files []ScanFile `json:"files"`
}

func (a *App) handleLoad(w http.ResponseWriter, r *http.Request) {
	c := a.clientOr400(w)
	if c == nil {
		return
	}
	var body loadRequest
	if !readBody(w, r, &body) {
		return
	}
	if len(body.Files) == 0 {
		fail(w, 400, fmt.Errorf("không có file nào được chọn"))
		return
	}
	if len(body.Files) > 3000 {
		fail(w, 400, fmt.Errorf("quá nhiều file trong 1 lần tải (%d > 3000) — thu hẹp khoảng ngày", len(body.Files)))
		return
	}
	jobID := a.newID("job")
	ctx, cancel := context.WithCancel(context.Background())
	job := &Job{
		ID: jobID, Status: "running", Phase: "download",
		Total: len(body.Files), cancel: cancel, startedAt: time.Now(),
	}
	for _, f := range body.Files {
		job.BytesTotal += f.Size
	}
	a.mu.Lock()
	a.jobs[jobID] = job
	a.mu.Unlock()
	go a.runJob(ctx, job, c, body.Files)
	writeJSON(w, 200, map[string]string{"jobId": jobID})
}

func (a *App) handleJob(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	j := a.jobs[r.PathValue("id")]
	if j == nil {
		a.mu.Unlock()
		fail(w, 404, fmt.Errorf("job không tồn tại"))
		return
	}
	snap := *j
	a.mu.Unlock()
	writeJSON(w, 200, snap)
}

func (a *App) handleJobCancel(w http.ResponseWriter, r *http.Request) {
	a.mu.Lock()
	j := a.jobs[r.PathValue("id")]
	if j == nil {
		a.mu.Unlock()
		fail(w, 404, fmt.Errorf("job không tồn tại"))
		return
	}
	if j.Status == "running" {
		j.Status = "canceled"
		j.cancel()
	}
	snap := *j
	a.mu.Unlock()
	writeJSON(w, 200, snap)
}

// countingReader báo số byte vừa đọc và nhớ lỗi của nguồn (để phân biệt lỗi mạng với archive hỏng).
type countingReader struct {
	r   io.Reader
	n   int64
	err error
	add func(int64)
}

func (c *countingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.n += int64(n)
	c.add(int64(n))
	if err != nil && err != io.EOF {
		c.err = err
	}
	return n, err
}

// loadArchive tải + giải nén 1 archive (bỏ qua nếu đã có trong cache), thử lại khi lỗi mạng.
func (a *App) loadArchive(ctx context.Context, c s3x.StorageClient, st *store.Store, keep bool, f ScanFile, add func(int64)) (sd store.SessionDir, err error) {
	defer func() {
		if rec := recover(); rec != nil {
			log.Printf("[job] panic: %v\n%s", rec, debug.Stack())
			err = fmt.Errorf("lỗi hệ thống: %v", rec)
		}
	}()
	ck := store.CacheKey(c.Bucket(), f.Key)
	if st.HasManifest(ck, f.Size) {
		add(f.Size)
		dir, _, _ := st.ExtractDirForKey(ck)
		m, _ := store.ReadManifest(dir) // archive không có file log → manifest rỗng, không góp dòng nào
		return store.SessionDir{Manifest: m, Dir: dir, Date: f.Date}, nil
	}
	for try := 1; ; try++ {
		var netErr error
		rc, _, err := c.GetObject(ctx, f.Key)
		if err != nil {
			netErr = err
		} else {
			counting := &countingReader{r: rc, add: add}
			// size dùng nhất quán cho manifest là size từ listing (console mode không trả size khi stream)
			res, xerr := st.ExtractArchive(ctx, ck, f.Size, counting, keep)
			rc.Close()
			if xerr == nil {
				return store.SessionDir{Manifest: store.Manifest{Key: ck, Files: res.Files}, Dir: res.Dir, Date: f.Date}, nil
			}
			err, netErr = xerr, counting.err
			if netErr != nil && try < loadAttempts {
				add(-counting.n) // lần sau tải lại từ đầu
			}
		}
		if netErr == nil || try == loadAttempts || ctx.Err() != nil {
			return sd, err
		}
		select {
		case <-ctx.Done():
			return sd, ctx.Err()
		case <-time.After(time.Duration(try) * retryDelay):
		}
	}
}

func (a *App) runJob(ctx context.Context, job *Job, c s3x.StorageClient, files []ScanFile) {
	defer job.cancel()
	update := func(fn func()) {
		a.mu.Lock()
		defer a.mu.Unlock()
		fn()
	}
	defer func() {
		if rec := recover(); rec != nil {
			log.Printf("[job] panic: %v\n%s", rec, debug.Stack())
			update(func() {
				job.Status = "error"
				job.Errors = append(job.Errors, fmt.Sprintf("lỗi hệ thống: %v", rec))
			})
		}
	}()
	a.mu.Lock()
	st := a.st
	keep := a.cfg.KeepArchives
	a.mu.Unlock()

	// 2 archive trùng thư mục đích thì phải lần lượt, không ghi đè nhau giữa chừng
	dirLocks := map[string]*sync.Mutex{}
	lockFor := func(f ScanFile) *sync.Mutex {
		dir, _, _ := st.ExtractDirForKey(store.CacheKey(c.Bucket(), f.Key))
		if dirLocks[dir] == nil {
			dirLocks[dir] = &sync.Mutex{}
		}
		return dirLocks[dir]
	}
	addBytes := func(n int64) { update(func() { job.BytesDone += n }) }

	loaded := make([]store.SessionDir, len(files)) // theo vị trí: giữ đúng thứ tự thời gian
	slots := make(chan struct{}, loadWorkers)
	var wg sync.WaitGroup
	for i, f := range files {
		slots <- struct{}{}
		if ctx.Err() != nil {
			break
		}
		lock := lockFor(f)
		wg.Add(1)
		go func() {
			defer func() { <-slots; wg.Done() }()
			lock.Lock()
			defer lock.Unlock()
			update(func() { job.Current = f.Key })
			sd, err := a.loadArchive(ctx, c, st, keep, f, addBytes)
			loaded[i] = sd
			update(func() {
				job.Done++
				if err != nil && ctx.Err() == nil {
					job.Errors = append(job.Errors, fmt.Sprintf("%s: %v", f.Key, err))
				}
			})
		}()
	}
	wg.Wait()
	if ctx.Err() != nil {
		update(func() { job.Status = "canceled" })
		return
	}
	var dirs []store.SessionDir
	for _, d := range loaded {
		if d.Dir != "" {
			dirs = append(dirs, d)
		}
	}
	if len(dirs) == 0 {
		update(func() {
			job.Status = "error"
			if len(job.Errors) == 0 {
				job.Errors = append(job.Errors, "không tải được file nào")
			}
		})
		return
	}
	update(func() { job.Phase, job.Current = "index", "" })
	sid, err := a.sessionFromDirs(dirs)
	update(func() {
		if err != nil {
			job.Status = "error"
			job.Errors = append(job.Errors, err.Error())
			return
		}
		job.SessionID = sid
		job.Status = "done"
	})
}

// helper dùng chung cho import: chuyển ExtractResult → Manifest JSON-ready.
func manifestToJSON(m store.Manifest) string {
	b, _ := json.Marshal(m)
	return string(b)
}
