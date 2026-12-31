package s3x

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Server có HTTP/2 vẫn phải đi HTTP/1.1, để mỗi lượt tải song song có kết nối riêng.
func TestConsoleTransportStaysOnHTTP1(t *testing.T) {
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, r.Proto)
	}))
	srv.EnableHTTP2 = true
	srv.StartTLS()
	defer srv.Close()
	http.DefaultClient.Get(srv.URL) // làm DefaultTransport khởi tạo h2 trước khi bị clone

	tr := newConsoleTransport()
	tr.TLSClientConfig.RootCAs = srv.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	resp, err := (&http.Client{Transport: tr}).Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if b, _ := io.ReadAll(resp.Body); string(b) != "HTTP/1.1" {
		t.Fatalf("proto = %s", b)
	}
}
