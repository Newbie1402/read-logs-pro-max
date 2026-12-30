package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"readlogs/internal/config"
)

// host công khai: không đụng clipboard của máy chủ, trả nội dung để trình duyệt tải về.
func TestCopyFileOnPublicHostReturnsText(t *testing.T) {
	app := &App{cfg: &config.Config{Host: "0.0.0.0"}}
	post := func(payload string) (*httptest.ResponseRecorder, map[string]any) {
		body, _ := json.Marshal(map[string]string{"json": payload})
		res := httptest.NewRecorder()
		app.handleCopyFile(res, httptest.NewRequest(http.MethodPost, "/api/copy-file", strings.NewReader(string(body))))
		var out map[string]any
		_ = json.Unmarshal(res.Body.Bytes(), &out)
		return res, out
	}
	_, out := post(`{"id":9007199254740993,"a":"<b>"}`)
	if want := "{\n  \"id\": 9007199254740993,\n  \"a\": \"<b>\"\n}"; out["copied"] != false || out["text"] != want {
		t.Fatalf("got %v", out)
	}
	if res, _ := post(`{"id":`); res.Code != 400 {
		t.Fatalf("JSON hỏng: status = %d, want 400", res.Code)
	}
}
