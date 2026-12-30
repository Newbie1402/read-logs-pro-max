package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"readlogs/internal/config"
)

func TestExitWithLastTab(t *testing.T) {
	old := tabGrace
	tabGrace = 150 * time.Millisecond
	defer func() { tabGrace = old }()

	app := &App{cfg: &config.Config{Host: "127.0.0.1"}, shutdownCh: make(chan struct{}), ExitWithLastTab: true}
	srv := httptest.NewServer(http.HandlerFunc(app.handleAlive))
	defer srv.Close()
	open := func() context.CancelFunc {
		ctx, cancel := context.WithCancel(context.Background())
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		return func() { cancel(); resp.Body.Close() }
	}
	exited := func(wait time.Duration) bool {
		select {
		case <-app.shutdownCh:
			return true
		case <-time.After(wait):
			return false
		}
	}

	first := open()
	first()
	second := open() // tải lại trang: đóng rồi mở lại ngay
	if exited(400 * time.Millisecond) {
		t.Fatal("tải lại trang không được làm thoát app")
	}
	third := open()
	second()
	if exited(400 * time.Millisecond) {
		t.Fatal("còn tab khác thì không được thoát")
	}
	third()
	if !exited(3 * time.Second) {
		t.Fatal("đóng tab cuối phải thoát app")
	}
}
