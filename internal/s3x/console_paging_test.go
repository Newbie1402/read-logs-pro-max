package s3x

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestConsolePaging(t *testing.T) {
	const first = `{"total":1,"objects":[{"name":"2026-12-21/a.tar.gz"}]}`
	const both = `{"objects":[{"name":"2026-12-21/a.tar.gz"},{"name":"2026-12-21/b.tar.gz"}]}`
	const second = `[{"key":"2026-12-21/b.tar.gz"}]`
	for _, tc := range []struct {
		name  string
		pages []string
		fail  bool
	}{
		{"empty", []string{first, second, `{"objects":[]}`}, false},
		{"null", []string{first, second, `null`}, false},
		{"null objects", []string{first, second, `{"objects":null}`}, false},
		{"larger limit", []string{first, first, both, both}, false},
		{"repeat", []string{first, first, first}, false},
		{"http error", []string{first, "503"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				i := int(calls.Add(1)) - 1
				q := r.URL.Query()
				limit, offset := 100, i
				if (tc.name == "repeat" || tc.name == "larger limit") && i >= 2 {
					limit, offset = 100<<(i-1), 0
				}
				if q.Get("prefix") != "2026-12-21/" || q.Get("recursive") != "true" || q.Get("limit") != fmt.Sprint(limit) || q.Get("offset") != fmt.Sprint(offset) {
					t.Errorf("unexpected request %s", r.URL)
				}
				if i >= len(tc.pages) || tc.pages[i] == "503" {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				}
				fmt.Fprint(w, tc.pages[i])
			}))
			defer server.Close()
			client := ConsoleClient{base: server.URL, bucket: "logs", hc: server.Client()}
			got, err := client.listObjectsForPrefix(context.Background(), "2026-12-21/")
			if int(calls.Load()) != len(tc.pages) {
				t.Errorf("requests = %d, want %d", calls.Load(), len(tc.pages))
			}
			if tc.name == "repeat" {
				if err != nil || len(got) != 1 || got[0].Key != "2026-12-21/a.tar.gz" {
					t.Fatalf("got %v, %v", got, err)
				}
				return
			}
			if tc.fail {
				if err == nil || len(got) != 0 {
					t.Fatalf("expected error without partial results, got %v, %v", got, err)
				}
				return
			}
			if err != nil || len(got) != 2 || got[0].Key != "2026-12-21/a.tar.gz" || got[1].Key != "2026-12-21/b.tar.gz" {
				t.Fatalf("got %v, %v", got, err)
			}
		})
	}
}
