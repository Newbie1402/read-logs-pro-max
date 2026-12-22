package dozzle

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Dozzle giả kiểu v11.6: bắt đăng nhập, đường dẫn stream cũ trả 404.
func TestLoginContainersAndStreamFallback(t *testing.T) {
	now := time.Now()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/token", func(w http.ResponseWriter, r *http.Request) {
		if r.PostFormValue("username") != "u" || r.PostFormValue("password") != "p" {
			http.Error(w, "bad", 401)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "jwt", Value: "ok", Path: "/"})
	})
	authed := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if c, err := r.Cookie("jwt"); err != nil || c.Value != "ok" {
				http.Error(w, "no", 401)
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /api/events/stream", authed(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "event: server-version\ndata: {}\n\nevent: containers-changed\ndata: [{\"id\":\"abc\",\"name\":\"app_web.1\",\"host\":\"h1\",\"state\":\"running\"}]\n\n")
	}))
	mux.HandleFunc("GET /api/containers/logs/stream", authed(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("container") != "h1/abc" {
			http.Error(w, "bad ref", 400)
			return
		}
		old := now.Add(-2 * time.Hour).UnixMilli()
		fmt.Fprintf(w, "data: {\"m\":\"too old\",\"ts\":%d}\n\n", old)
		fmt.Fprintf(w, "data: {\"m\":\"a &lt;b&gt;\",\"ts\":%d}\n\n", now.UnixMilli())
		fmt.Fprintf(w, "data: {\"m\":[{\"m\":\"Exception\"},{\"m\":\"\\tat x\"}],\"ts\":%d}\n\n", now.UnixMilli())
		fmt.Fprint(w, "event: ping\ndata: {}\n\n")
	}))
	srv := httptest.NewServer(mux)
	defer srv.Close()

	c := New(srv.URL+"/", "u", "p")
	ctx := context.Background()
	cts, err := c.Containers(ctx) // chưa login: phải tự login khi gặp 401
	if err != nil || len(cts) != 1 || cts[0].Host != "h1" {
		t.Fatalf("containers = %v, %v", cts, err)
	}
	var got []string
	if err := c.Stream(ctx, cts[0], now.Add(-time.Hour), func(l Line) { got = append(got, l.Text) }); err != nil {
		t.Fatal(err)
	}
	if want := "a <b>|Exception\n\tat x"; strings.Join(got, "|") != want {
		t.Fatalf("got %q want %q", strings.Join(got, "|"), want)
	}
}

// Dozzle giả kiểu v10.5.3: thiếu levels thì không trả dòng nào; /logs chỉ giữ 500 dòng cuối.
func TestV10HistorySplitsAndNeedsLevels(t *testing.T) {
	base := time.Now().Add(-time.Hour).Truncate(time.Millisecond)
	var all []int64
	for i := 0; i < 1234; i++ {
		all = append(all, base.Add(time.Duration(i)*2*time.Second).UnixMilli())
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/hosts/{h}/containers/{id}/logs", func(w http.ResponseWriter, r *http.Request) {
		if len(r.URL.Query()["levels"]) == 0 {
			return
		}
		from, _ := time.Parse(time.RFC3339Nano, r.URL.Query().Get("from"))
		to, _ := time.Parse(time.RFC3339Nano, r.URL.Query().Get("to"))
		var hit []int64
		for _, ts := range all {
			if ts >= from.UnixMilli() && ts <= to.UnixMilli() {
				hit = append(hit, ts)
			}
		}
		if len(hit) > histMax {
			hit = hit[len(hit)-histMax:]
		}
		for _, ts := range hit {
			fmt.Fprintf(w, "{\"m\":\"l%d\",\"ts\":%d}\n", ts, ts)
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	var got []int64
	err := New(srv.URL, "", "").History(context.Background(), Container{ID: "x", Host: "h"},
		base, base.Add(time.Hour), func(l Line) { got = append(got, l.TS.UnixMilli()) })
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(all) {
		t.Fatalf("got %d lines, want %d", len(got), len(all))
	}
	for i := range got {
		if got[i] != all[i] {
			t.Fatalf("line %d out of order", i)
		}
	}
}
