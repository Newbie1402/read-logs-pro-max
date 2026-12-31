// Package dozzle: đăng nhập Dozzle (simple auth) và kéo luồng log realtime (SSE) của container.
// Hỗ trợ Dozzle v10+ (đường dẫn stream cũ lẫn mới của v11.6+).
package dozzle

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type Client struct {
	base, user, pass string
	hc               *http.Client
}

type Container struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Host  string `json:"host"`
	State string `json:"state"`
	Image string `json:"image"`

	CPULimit    float64 `json:"cpuLimit"`    // số core, 0 = không giới hạn
	MemoryLimit float64 `json:"memoryLimit"` // byte, 0 = không giới hạn
}

// Stat: mức dùng tài nguyên của 1 container tại một thời điểm.
type Stat struct {
	ID          string  `json:"id"`
	CPU         float64 `json:"cpu"`         // 100 = 1 core
	MemoryUsage float64 `json:"memoryUsage"` // byte
}

// Line: một bản ghi log Dozzle đã chuyển về văn bản thuần.
type Line struct {
	TS   time.Time
	Text string
}

// New: base là URL Dozzle (có thể kèm base path, ví dụ https://x.com/dozzle).
func New(base, user, pass string) *Client {
	jar, _ := cookiejar.New(nil)
	return &Client{base: strings.TrimRight(strings.TrimSpace(base), "/"), user: user, pass: pass,
		hc: &http.Client{Jar: jar}}
}

// Login lấy cookie jwt; bỏ qua nếu không điền user (Dozzle không khóa).
func (c *Client) Login(ctx context.Context) error {
	if c.user == "" {
		return nil
	}
	form := url.Values{"username": {c.user}, "password": {c.pass}}
	req, _ := http.NewRequestWithContext(ctx, "POST", c.base+"/api/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := c.hc.Do(req)
	if err != nil {
		return fmt.Errorf("không kết nối được Dozzle: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("đăng nhập Dozzle lỗi (HTTP %d): %s", resp.StatusCode, strings.TrimSpace(string(b)))
	}
	return nil
}

// get mở request SSE; tự đăng nhập lại 1 lần khi gặp 401.
func (c *Client) get(ctx context.Context, path string) (*http.Response, error) {
	for try := 0; ; try++ {
		req, _ := http.NewRequestWithContext(ctx, "GET", c.base+path, nil)
		req.Header.Set("Accept", "text/event-stream")
		resp, err := c.hc.Do(req)
		if err != nil {
			return nil, fmt.Errorf("không kết nối được Dozzle: %v", err)
		}
		if resp.StatusCode == 401 && try == 0 && c.user != "" {
			resp.Body.Close()
			if err := c.Login(ctx); err != nil {
				return nil, err
			}
			continue
		}
		if resp.StatusCode != 200 {
			resp.Body.Close()
			if resp.StatusCode == 401 {
				return nil, fmt.Errorf("Dozzle yêu cầu đăng nhập — điền user/mật khẩu Dozzle trong Cài đặt")
			}
			return resp, fmt.Errorf("Dozzle trả HTTP %d cho %s", resp.StatusCode, path)
		}
		return resp, nil
	}
}

// readSSE gọi fn(event, data) cho từng sự kiện; fn trả false để dừng.
func readSSE(r io.Reader, fn func(event, data string) bool) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 64<<20) // containers-changed có thể rất lớn
	var event string
	var data strings.Builder
	for sc.Scan() {
		line := sc.Text()
		switch {
		case line == "":
			if data.Len() > 0 && !fn(event, data.String()) {
				return nil
			}
			event = ""
			data.Reset()
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(line[6:])
		case strings.HasPrefix(line, "data:"):
			if data.Len() > 0 {
				data.WriteByte('\n')
			}
			data.WriteString(strings.TrimPrefix(line[5:], " "))
		}
	}
	return sc.Err()
}

// Containers: đọc sự kiện containers-changed đầu tiên của /api/events/stream.
func (c *Client) Containers(ctx context.Context) ([]Container, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	resp, err := c.get(ctx, "/api/events/stream")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var out []Container
	var perr error
	err = readSSE(resp.Body, func(ev, data string) bool {
		if ev != "containers-changed" {
			return true
		}
		perr = json.Unmarshal([]byte(data), &out)
		return false
	})
	if perr != nil {
		return nil, fmt.Errorf("đọc danh sách container lỗi: %v", perr)
	}
	if out == nil && err != nil {
		return nil, err
	}
	return out, nil
}

// Stats gọi fn cho từng số đo của mọi container tới khi ctx hủy hoặc mất kết nối.
func (c *Client) Stats(ctx context.Context, fn func(Stat)) error {
	resp, err := c.get(ctx, "/api/events/stream")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return readSSE(resp.Body, func(ev, data string) bool {
		var s Stat
		if ev == "container-stat" && json.Unmarshal([]byte(data), &s) == nil {
			fn(s)
		}
		return true
	})
}

type logEvent struct {
	M  json.RawMessage `json:"m"`
	RM string          `json:"rm"`
	TS int64           `json:"ts"`
}

// Dozzle tự bọc URL trong m bằng thẻ <a>, để nguyên sẽ làm hỏng JSON có chứa URL.
var autoLink = regexp.MustCompile(`<a href="[^"]*" target="_blank" rel="noopener noreferrer external">(.*?)</a>`)

// plain trả m về đúng chữ gốc; phải bỏ thẻ trước khi unescape để không đụng thẻ <a> có sẵn trong log.
func plain(m string) string {
	return html.UnescapeString(autoLink.ReplaceAllString(m, "$1"))
}

// text: m là chuỗi, mảng fragment {m} (nhóm nhiều dòng) hoặc object JSON.
func (e logEvent) text() string {
	if e.RM != "" {
		return html.UnescapeString(e.RM)
	}
	var s string
	if json.Unmarshal(e.M, &s) == nil {
		return plain(s)
	}
	var frags []struct {
		M string `json:"m"`
	}
	if json.Unmarshal(e.M, &frags) == nil {
		parts := make([]string, len(frags))
		for i, f := range frags {
			parts[i] = plain(f.M)
		}
		return strings.Join(parts, "\n")
	}
	return string(e.M)
}

func tsOf(v int64) time.Time {
	if v > 1e14 { // phòng khi Dozzle đổi sang micro/nano giây
		return time.Unix(0, v)
	}
	return time.UnixMilli(v)
}

// Dozzle v10 chỉ trả dòng có level nằm trong danh sách này — thiếu là mất log.
const levelsQ = "levels=error&levels=warn&levels=info&levels=debug&levels=trace&levels=fatal&levels=unknown"

// histMax: Dozzle v10 chỉ giữ 500 dòng cuối của mỗi lần gọi /logs?from&to.
const histMax = 500

// ErrNoHistory: bản Dozzle này không có API lấy log theo khoảng thời gian (v11.6+).
var ErrNoHistory = fmt.Errorf("Dozzle không hỗ trợ lấy log cũ theo thời gian")

// History đọc log trong [from, to) theo đúng thứ tự; khoảng nào chạm trần 500 dòng thì chia đôi.
func (c *Client) History(ctx context.Context, ct Container, from, to time.Time, fn func(Line)) error {
	path := fmt.Sprintf("/api/hosts/%s/containers/%s/logs?stdout=1&stderr=1&%s&from=%s&to=%s",
		url.PathEscape(ct.Host), url.PathEscape(ct.ID), levelsQ,
		url.QueryEscape(from.UTC().Format(time.RFC3339Nano)), url.QueryEscape(to.UTC().Format(time.RFC3339Nano)))
	resp, err := c.get(ctx, path)
	if resp != nil && resp.StatusCode == 404 {
		return ErrNoHistory
	}
	if err != nil {
		return err
	}
	var events []logEvent
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 64*1024), 64<<20)
	for sc.Scan() {
		var e logEvent
		if json.Unmarshal(sc.Bytes(), &e) == nil {
			events = append(events, e)
		}
	}
	resp.Body.Close()
	if err := sc.Err(); err != nil {
		return err
	}
	if len(events) >= histMax && to.Sub(from) > time.Second {
		mid := from.Add(to.Sub(from) / 2)
		if err := c.History(ctx, ct, from, mid, fn); err != nil {
			return err
		}
		return c.History(ctx, ct, mid, to, fn)
	}
	for _, e := range events {
		if t := tsOf(e.TS); !t.Before(from) && t.Before(to) {
			fn(Line{TS: t, Text: e.text()})
		}
	}
	return nil
}

// Stream đọc log của 1 container từ since tới khi ctx hủy hoặc container dừng (trả nil).
// Dozzle v10 chỉ stream từ lúc kết nối — phần trước đó lấy bằng History.
func (c *Client) Stream(ctx context.Context, ct Container, since time.Time, fn func(Line)) error {
	q := "stdout=1&stderr=1&" + levelsQ + "&since=" + url.QueryEscape(since.UTC().Format(time.RFC3339Nano))
	resp, err := c.get(ctx, fmt.Sprintf("/api/hosts/%s/containers/%s/logs/stream?%s",
		url.PathEscape(ct.Host), url.PathEscape(ct.ID), q))
	if resp != nil && resp.StatusCode == 404 { // Dozzle v11.6+ đổi đường dẫn
		resp, err = c.get(ctx, "/api/containers/logs/stream?container="+url.QueryEscape(ct.Host+"/"+ct.ID)+"&"+q)
	}
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	err = readSSE(resp.Body, func(ev, data string) bool {
		var batch []logEvent
		switch ev {
		case "", "message":
			var e logEvent
			if json.Unmarshal([]byte(data), &e) != nil {
				return true
			}
			batch = []logEvent{e}
		case "logs-backfill":
			_ = json.Unmarshal([]byte(data), &batch)
		default:
			return true
		}
		for _, e := range batch {
			if t := tsOf(e.TS); !t.Before(since) { // bản cũ không hiểu since → tự lọc
				fn(Line{TS: t, Text: e.text()})
			}
		}
		return true
	})
	if ctx.Err() != nil {
		return nil
	}
	return err
}
