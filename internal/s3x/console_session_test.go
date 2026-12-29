package s3x

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Phiên Console hết hạn (401 bản cũ, 403 bản mới) phải tự đăng nhập lại.
func TestConsoleReloginOnExpiredSession(t *testing.T) {
	for _, expired := range []int{401, 403} {
		logins, token := 0, ""
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/login" {
				logins++
				token = fmt.Sprint("t", logins)
				http.SetCookie(w, &http.Cookie{Name: "token", Value: token, Path: "/"})
				w.WriteHeader(http.StatusNoContent)
				return
			}
			if ck, err := r.Cookie("token"); err != nil || ck.Value != token {
				w.WriteHeader(expired)
				return
			}
			fmt.Fprint(w, `{"buckets":[{"name":"logs"}]}`)
		}))
		c, err := NewConsoleClient(server.URL, "u", "p", "logs")
		if err != nil {
			t.Fatal(err)
		}
		token = "revoked"
		got, err := c.ListBuckets(context.Background())
		if err != nil || len(got) != 1 || logins != 2 {
			t.Errorf("HTTP %d: got %v, %v, logins=%d", expired, got, err, logins)
		}
		server.Close()
	}
}
