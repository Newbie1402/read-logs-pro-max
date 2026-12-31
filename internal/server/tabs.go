package server

import (
	"net/http"
	"time"
)

// tabGrace: tải lại trang cũng làm đứt kết nối, chờ một nhịp rồi mới kết luận là đã đóng tab.
var tabGrace = 3 * time.Second

// handleAlive giữ kết nối suốt lúc tab còn mở; tab cuối cùng đóng thì thoát app.
func (a *App) handleAlive(w http.ResponseWriter, r *http.Request) {
	if !a.ExitWithLastTab || !a.isLocal() {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	a.tabMu.Lock()
	a.tabs++
	if a.tabTimer != nil {
		a.tabTimer.Stop()
	}
	a.tabMu.Unlock()
	defer func() {
		a.tabMu.Lock()
		defer a.tabMu.Unlock()
		if a.tabs--; a.tabs == 0 {
			a.tabTimer = time.AfterFunc(tabGrace, func() {
				a.tabMu.Lock()
				defer a.tabMu.Unlock()
				if a.tabs == 0 {
					a.requestShutdown()
				}
			})
		}
	}()
	w.WriteHeader(http.StatusOK)
	_ = http.NewResponseController(w).Flush()
	select {
	case <-r.Context().Done():
	case <-a.shutdownCh:
	}
}
