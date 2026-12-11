package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"readlogs/internal/config"
)

func TestHealthIsPublicWhenAppPasswordIsEnabled(t *testing.T) {
	app := &App{authPass: "secret"}
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	res := httptest.NewRecorder()

	app.authGate(http.HandlerFunc(handleHealth)).ServeHTTP(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("health status = %d, want %d", res.Code, http.StatusOK)
	}
	if got := res.Body.String(); got != "ok\n" {
		t.Fatalf("health body = %q, want %q", got, "ok\n")
	}
}

func TestShutdownIsLocalOnly(t *testing.T) {
	app := &App{
		cfg:        &config.Config{Host: "127.0.0.1"},
		shutdownCh: make(chan struct{}),
	}
	res := httptest.NewRecorder()
	app.handleShutdown(res, httptest.NewRequest(http.MethodPost, "/api/shutdown", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("shutdown status = %d, want %d", res.Code, http.StatusOK)
	}
	select {
	case <-app.shutdownCh:
	default:
		t.Fatal("shutdown request did not notify main")
	}
}

func TestShutdownRejectsPublicHost(t *testing.T) {
	app := &App{
		cfg:        &config.Config{Host: "0.0.0.0"},
		shutdownCh: make(chan struct{}),
	}
	res := httptest.NewRecorder()
	app.handleShutdown(res, httptest.NewRequest(http.MethodPost, "/api/shutdown", nil))
	if res.Code != http.StatusForbidden {
		t.Fatalf("public shutdown status = %d, want %d", res.Code, http.StatusForbidden)
	}
}

func TestSwarmTaskNameCollapsesToService(t *testing.T) {
	for in, want := range map[string]string{
		"app_web.1.k3j2h1g0f9e8d7c6b5a4z3y2x": "app_web",
		"proj-api-1":                          "proj-api-1",
		"evc-accounting":                      "evc-accounting",
	} {
		if got := swarmTask.ReplaceAllString(in, "$1"); got != want {
			t.Errorf("%s → %s, want %s", in, got, want)
		}
	}
}

func TestLineDedupDropsRepeatedHeaderWithContinuation(t *testing.T) {
	d := newLineDedup(3)
	h1 := "2026-12-11T08:10:20.368Z  INFO 1 --- [a] [t1] x : first"
	h2 := "2026-12-11T08:10:20.383Z  INFO 1 --- [a] [t2] x : second"
	if got := d.filter(h1 + "\n" + h2 + "\n\tat y"); got != h1+"\n"+h2+"\n\tat y" {
		t.Fatalf("first pass changed text: %q", got)
	}
	if got := d.filter(h2 + "\n\tat y"); got != "" {
		t.Fatalf("duplicate group kept: %q", got)
	}
	if got := d.filter("\tat y"); got != "" {
		t.Fatalf("continuation of duplicate kept: %q", got)
	}
	h3 := "2026-12-11T08:10:21.000Z  INFO 1 --- [a] [t1] x : third"
	if got := d.filter(h3 + "\n\tat y"); got != h3+"\n\tat y" {
		t.Fatalf("new header dropped: %q", got)
	}
}
