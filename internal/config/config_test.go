package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWritableOr(t *testing.T) {
	dir := t.TempDir()
	if got := writableOr(dir, "khac"); got != dir {
		t.Fatalf("thư mục ghi được phải được giữ, got %q", got)
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Fatalf("còn sót file thử: %v", left)
	}
	if got := writableOr(filepath.Join(dir, "khong-co"), "khac"); got != "khac" {
		t.Fatalf("không ghi được phải dùng fallback, got %q", got)
	}
}
