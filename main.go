// Log Viewer — đọc logs MinIO nhẹ nhàng, chạy local trên macOS/Windows.
package main

import (
	"bytes"
	"context"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"readlogs/internal/config"
	"readlogs/internal/server"
	"readlogs/internal/store"
)

//go:embed web
var webFS embed.FS

func main() {
	log.SetFlags(log.Ltime)
	portFlag := flag.String("port", "", "port HTTP (mặc định: PORT trong .env hoặc 8765)")
	hostFlag := flag.String("host", "", "địa chỉ bind (mặc định: HOST trong .env hoặc 127.0.0.1; VPS dùng 0.0.0.0)")
	noOpen := flag.Bool("no-open", false, "không tự mở trình duyệt")
	flag.Parse()

	cfg := config.Load()
	if *portFlag != "" {
		cfg.Port = *portFlag
	}
	if *hostFlag != "" {
		cfg.Host = *hostFlag
	}
	st, err := store.New(cfg.CacheDir)
	if err != nil {
		fatalf("không tạo được thư mục cache %s: %v", cfg.CacheDir, err)
	}
	go func() { // dọn cache có thể rất lâu với hàng nghìn file — chạy nền
		st.RemoveTmpParts()
		if n := st.CleanOld(cfg.AutoCleanDays); n > 0 {
			log.Printf("[cache] tự dọn %d thư mục cũ hơn %d ngày", n, cfg.AutoCleanDays)
		}
	}()

	app, err := server.New(cfg, st, webFS, cfg.AppPassword)
	if err != nil {
		fatalf("khởi tạo app lỗi: %v", err)
	}
	// Dock chỉ có "Bắt buộc thoát" cho app không có cửa sổ, nên trên Mac đóng tab là thoát luôn
	app.ExitWithLastTab = runtime.GOOS == "darwin" && !*noOpen

	url := fmt.Sprintf("http://localhost:%s", cfg.Port)
	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		// bấm icon lần nữa khi app đang chạy ngầm: chỉ mở lại trình duyệt
		if !*noOpen && isLogViewer(url) {
			openBrowser(url)
			return
		}
		fatalf("không mở được cổng %s: %v", cfg.Port, err)
	}
	srv := &http.Server{Handler: app.Routes(), ReadHeaderTimeout: 10 * time.Second}

	fmt.Printf("╔══════════════════════════════════════════╗\n")
	fmt.Printf("║  Log Viewer %s\n", server.Version)
	if cfg.Host == "0.0.0.0" || cfg.Host == "" {
		fmt.Printf("║  Lắng nghe:     0.0.0.0:%s (mọi mạng)\n", cfg.Port)
	} else {
		fmt.Printf("║  Đang chạy tại: %s\n", url)
	}
	fmt.Printf("║  Khóa truy cập: %s\n", map[bool]string{true: "BẬT (APP_PASSWORD)", false: "không"}[cfg.AppPassword != ""])
	fmt.Printf("║  Cache:        %s\n", cfg.CacheDir)
	fmt.Printf("║  Dừng app:     Ctrl+C  (cache giữ nguyên để lần sau mở nhanh)\n")
	fmt.Printf("╚══════════════════════════════════════════╝\n")

	if !*noOpen && (cfg.Host == "127.0.0.1" || cfg.Host == "localhost") {
		go func() {
			time.Sleep(400 * time.Millisecond)
			openBrowser(url)
		}()
	}

	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server lỗi: %v", err)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, os.Interrupt, syscall.SIGTERM)
	select {
	case <-sig:
	case <-app.ShutdownRequested():
	}
	fmt.Println("\nĐang tắt...")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	srv.Shutdown(ctx)
	fmt.Println("Tạm biệt! Cache log vẫn nằm ở:", cfg.CacheDir)
}

func fatalf(format string, args ...any) {
	msg := fmt.Sprintf(format, args...)
	alert(msg)
	log.Fatal(msg)
}

// isLogViewer: thứ đang giữ cổng có phải là Log Viewer không.
func isLogViewer(url string) bool {
	c := http.Client{Timeout: 3 * time.Second}
	resp, err := c.Get(url)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	head, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return bytes.Contains(head, []byte("<title>Log Viewer"))
}

func openBrowser(url string) {
	switch runtime.GOOS {
	case "darwin":
		_ = run("open", url)
	case "windows":
		_ = run("cmd", "/c", "start", "", url)
	default:
		_ = run("xdg-open", url)
	}
}

func run(name string, args ...string) error {
	return exec.Command(name, args...).Start()
}
