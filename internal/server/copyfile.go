package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// handleCopyFile gói JSON thành file .json rồi đặt file đó vào clipboard của máy, để dán thẳng
// vào khung chat (trình duyệt không được phép tự đặt file vào clipboard).
// Không đặt được (app chạy trên VPS, thiếu công cụ) thì trả nội dung để trình duyệt tải về.
func (a *App) handleCopyFile(w http.ResponseWriter, r *http.Request) {
	var body struct {
		JSON string `json:"json"`
	}
	if !readBody(w, r, &body) {
		return
	}
	var out bytes.Buffer
	if err := json.Indent(&out, []byte(body.JSON), "", "  "); err != nil { // chỉ thụt dòng, giữ nguyên số dài
		fail(w, 400, fmt.Errorf("JSON không hợp lệ: %v", err))
		return
	}
	name := "log-" + time.Now().Format("20060102-150405") + ".json"
	copied := false
	if a.isLocal() {
		path, err := writeCopyFile(name, out.Bytes())
		if err == nil {
			err = clipboardFile(path)
		}
		if err != nil {
			log.Printf("[copy] không đặt được file vào clipboard: %v", err)
		}
		copied = err == nil
	}
	resp := map[string]any{"copied": copied, "name": name}
	if !copied {
		resp["text"] = out.String()
	}
	writeJSON(w, 200, resp)
}

// writeCopyFile ghi file vào thư mục tạm riêng của user; payload có thể chứa token nên file quá 1 giờ bị xóa ở lần copy sau.
func writeCopyFile(name string, data []byte) (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(cache, "LogViewer", "copy")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if fi, err := e.Info(); err == nil && time.Since(fi.ModTime()) > time.Hour {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
	path := filepath.Join(dir, name)
	return path, os.WriteFile(path, data, 0o600)
}

func clipboardFile(path string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("osascript", "-e", "on run argv", "-e", "set the clipboard to (POSIX file (item 1 of argv))", "-e", "end run", path)
	case "windows":
		cmd = exec.Command("powershell", "-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath $env:LV_COPY_FILE")
		cmd.Env = append(os.Environ(), "LV_COPY_FILE="+path)
	default:
		cmd = exec.Command("xclip", "-selection", "clipboard", "-t", "text/uri-list")
		cmd.Stdin = strings.NewReader((&url.URL{Scheme: "file", Path: path}).String() + "\r\n")
	}
	return cmd.Run()
}
