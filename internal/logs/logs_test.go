package logs

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const sampleHeader = "2026-09-15T14:49:24.108Z  INFO 1 --- [evc-accounting] [AsyncJobBankMigrationThread-5206] c.e.e.s.b.p.SMS.SmsLegacyApiClient       : >>> [SUCCESS] Đồng bộ SMS sang Legacy thành công. MACK=ACB150920260223, Payload: {\"MACK\":\"ACB150920260223\",\"NGANHANG\":\"ACB\"}"

func TestParseHeader(t *testing.T) {
	ts, level, app, thread, logger, msg, ok := ParseHeader(sampleHeader)
	if !ok {
		t.Fatal("ParseHeader fails với dòng chuẩn")
	}
	if ts != "2026-09-15T14:49:24.108Z" {
		t.Errorf("ts = %q", ts)
	}
	if level != "INFO" {
		t.Errorf("level = %q", level)
	}
	if app != "evc-accounting" {
		t.Errorf("app = %q", app)
	}
	if thread != "AsyncJobBankMigrationThread-5206" {
		t.Errorf("thread = %q", thread)
	}
	if logger != "c.e.e.s.b.p.SMS.SmsLegacyApiClient" {
		t.Errorf("logger = %q", logger)
	}
	if !strings.HasPrefix(msg, ">>> [SUCCESS]") {
		t.Errorf("msg = %q", msg)
	}
}

func TestParseHeaderErrorLevel(t *testing.T) {
	line := "2026-09-15T14:49:24.108Z ERROR 1 --- [evc-accounting] [tomcat-handler-405] a.b.C : boom"
	_, level, _, _, _, _, ok := ParseHeader(line)
	if !ok || level != "ERROR" {
		t.Fatalf("level=%q ok=%v", level, ok)
	}
}

func TestIsStart(t *testing.T) {
	if !IsStart(sampleHeader) {
		t.Error("header phải là start")
	}
	if IsStart("\tat com.example.Foo.bar(Foo.java:12)") {
		t.Error("stack trace không phải start")
	}
}

func writeTestFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "test.log")
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

// 5000 entries ~ 250KB → nhiều chunk 64KB
func buildContent(n int) string {
	var b strings.Builder
	for i := 0; i < n; i++ {
		b.WriteString("2026-09-15T14:49:24.")
		b.WriteString(pad3(i % 1000))
		b.WriteString("Z  INFO 1 --- [app] [thread-")
		b.WriteString(pad3(i % 100))
		b.WriteString("] c.e.Logger : mesage so ")
		b.WriteString(pad3(i))
		b.WriteString(" {\"k\":")
		b.WriteString(pad3(i))
		b.WriteString("}\n")
		if i%10 == 0 {
			b.WriteString("\tat com.example.Foo.bar(Foo.java:12)\n")
			b.WriteString("\tat com.example.Baz.qux(Baz.java:3)\n")
		}
	}
	return b.String()
}

func pad3(n int) string { return fmt.Sprintf("%03d", n) }

func TestBuildIndexAndRead(t *testing.T) {
	p := writeTestFile(t, buildContent(5000))
	ix, err := BuildIndex(p)
	if err != nil {
		t.Fatal(err)
	}
	if ix.Entries != 5000 {
		t.Fatalf("Entries = %d, muốn 5000", ix.Entries)
	}
	if len(ix.Chunks) < 2 {
		t.Fatalf("Chunks = %d, muốn >= 2", len(ix.Chunks))
	}

	// đọc đầu
	entries, err := ReadEntries(ix, 0, 3)
	if err != nil || len(entries) != 3 {
		t.Fatalf("Read(0,3) = %d entries, err=%v", len(entries), err)
	}
	if entries[0].Idx != 0 || !strings.HasPrefix(entries[0].Msg, "mesage so 000 {\"k\":000}") {
		t.Errorf("entry0 msg = %q", entries[0].Msg)
	}

	// đọc giữa (vượt chunk)
	mid, err := ReadEntries(ix, 2500, 5)
	if err != nil || len(mid) != 5 {
		t.Fatalf("Read(2500,5) = %d entries, err=%v", len(mid), err)
	}
	for i, e := range mid {
		if e.Idx != int64(2500+i) {
			t.Errorf("mid[%d].Idx = %d", i, e.Idx)
		}
	}
	if !strings.Contains(mid[0].Msg, "2500") {
		t.Errorf("mid[0].Msg = %q", mid[0].Msg)
	}

	// đọc cuối
	tail, err := ReadEntries(ix, 4998, 10)
	if err != nil || len(tail) != 2 {
		t.Fatalf("Read(4998,10) = %d entries, err=%v", len(tail), err)
	}
	if tail[1].Idx != 4999 {
		t.Errorf("tail[1].Idx = %d", tail[1].Idx)
	}

	// entry có continuation: entry 0 có 2 dòng stacktrace
	e0, _ := ReadEntries(ix, 0, 1)
	if e0[0].Msg == "" || !strings.Contains(e0[0].Msg, "\n\tat com.example.Foo.bar") {
		t.Errorf("entry0 phải chứa continuation, msg=%q", e0[0].Msg)
	}
	if !strings.Contains(e0[0].Raw, "2026-09-15") {
		t.Errorf("raw phải chứa header")
	}
}

func TestSearch(t *testing.T) {
	p := writeTestFile(t, buildContent(1000))
	ix, err := BuildIndex(p)
	if err != nil {
		t.Fatal(err)
	}
	var hits []int64
	Search(ix, "mesage so 09", "", func(local int64, e Entry) bool {
		hits = append(hits, local)
		return true
	})
	// i = 90..99 → 10 hits
	if len(hits) != 10 {
		t.Errorf("hits = %d, muốn 10: %v", len(hits), hits)
	}
	// dừng sớm
	count := 0
	Search(ix, "mesage so", "", func(int64, Entry) bool {
		count++
		return count < 5
	})
	if count != 5 {
		t.Errorf("dừng sớm không hoạt động: %d", count)
	}
}

func TestSearchMultipleConditions(t *testing.T) {
	content := strings.Join([]string{
		"2026-09-15T14:49:24.108Z  INFO 1 --- [app] [worker-1] c.e.Info : timeout waiting for retry",
		"2026-09-15T14:49:25.108Z  ERROR 1 --- [app] [worker-2] c.e.Bank : timeout waiting for retry",
		"2026-09-15T14:49:26.108Z  ERROR 1 --- [app] [worker-2] c.e.Bank : timeout health check",
	}, "\n") + "\n"
	ix, err := BuildIndex(writeTestFile(t, content))
	if err != nil {
		t.Fatal(err)
	}
	var hits []int64
	err = Search(ix, `"timeout waiting" level:ERROR thread:worker-2 -retry`, "", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 0 {
		t.Fatalf("negative term phải loại kết quả, got %v", hits)
	}

	hits = nil
	err = Search(ix, `"timeout waiting" level:ERROR thread:worker-2`, "", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0] != 1 {
		t.Fatalf("lọc nhiều điều kiện = %v, want [1]", hits)
	}

	hits = nil
	err = SearchScan(ix, `timeout level:ERROR thread:worker-2 -health`, "", context.Background(), func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 || hits[0] != 1 {
		t.Fatalf("SearchScan nhiều điều kiện = %v, want [1]", hits)
	}

	hits = nil
	err = Search(ix, "", "INFO,ERROR", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil || len(hits) != 3 {
		t.Fatalf("multi-level search = %v err=%v, want all 3", hits, err)
	}
	hits = nil
	err = Search(ix, "", "-INFO", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil || len(hits) != 2 || hits[0] != 1 || hits[1] != 2 {
		t.Fatalf("excluded-level search = %v err=%v, want [1 2]", hits, err)
	}

	hits = nil
	err = Search(ix, `timeout AND worker-2`, "", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 2 || hits[0] != 1 || hits[1] != 2 {
		t.Fatalf("AND search = %v, want [1 2]", hits)
	}

	orContent := strings.Join([]string{
		"2026-09-15T14:49:24.108Z  INFO 1 --- [app] [worker-1] c.e.Info : GET /seat/123",
		"2026-09-15T14:49:25.108Z  INFO 1 --- [app] [worker-1] c.e.Info : GET /issue/456",
		"2026-09-15T14:49:26.108Z  INFO 1 --- [app] [worker-1] c.e.Info : GET /health",
	}, "\n") + "\n"
	orIndex, err := BuildIndex(writeTestFile(t, orContent))
	if err != nil {
		t.Fatal(err)
	}
	hits = nil
	err = Search(orIndex, "/seat OR /issue", "", func(local int64, _ Entry) bool {
		hits = append(hits, local)
		return true
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 2 || hits[0] != 0 || hits[1] != 1 {
		t.Fatalf("OR search = %v, want [0 1]", hits)
	}

	var exported bytes.Buffer
	count, err := orIndexSession(orIndex).ExportSearch(&exported, "/seat OR /issue", "", context.Background())
	if err != nil || count != 2 || !strings.Contains(exported.String(), "/seat/123") || !strings.Contains(exported.String(), "/issue/456") {
		t.Fatalf("export search count=%d err=%v body=%q", count, err, exported.String())
	}
}

func orIndexSession(ix *FileIndex) *Session {
	return NewSession("test", []*FileIndex{ix}, []FileMeta{{Name: ix.Name, Entries: ix.Entries}})
}

// Log live: GrowIndex + SearchScanFrom trên file ghi nối thêm phải khớp hệt quét lại từ đầu.
func TestGrowIndexAndSearchFromMatchFullScan(t *testing.T) {
	p := writeTestFile(t, "")
	f, err := os.OpenFile(p, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	ix, err := BuildIndex(p)
	if err != nil {
		t.Fatal(err)
	}
	pad := strings.Repeat("x", 300)
	n := 0
	for round := 0; round < 6; round++ {
		for i := 0; i < 700; i++ {
			lv := "INFO"
			if n%7 == 0 {
				lv = "ERROR"
			}
			fmt.Fprintf(f, "2026-12-11T08:10:%02d.%03dZ  %s 1 --- [app] [t-%d] c.e.X : msg %d %s\n\tat stack %d\n", n%60, n%1000, lv, n%4, n, pad, n)
			n++
		}
		if ix, err = GrowIndex(ix); err != nil {
			t.Fatal(err)
		}
		full, err := BuildIndex(p)
		if err != nil {
			t.Fatal(err)
		}
		if ix.Entries != full.Entries || ix.Entries != int64(n) {
			t.Fatalf("round %d: grow=%d full=%d want=%d", round, ix.Entries, full.Entries, n)
		}
		from := int64(n - 700 - 3)
		var got []int64
		_ = SearchScanFrom(ix, from, "", "ERROR", context.Background(), func(local int64, e Entry) bool {
			if !strings.Contains(e.Msg, fmt.Sprintf("msg %d ", local)) {
				t.Fatalf("local %d has wrong entry %q", local, e.Msg[:20])
			}
			got = append(got, local)
			return true
		})
		var want []int64
		_ = SearchScan(full, "", "ERROR", context.Background(), func(local int64, _ Entry) bool {
			if local >= from {
				want = append(want, local)
			}
			return true
		})
		if fmt.Sprint(got) != fmt.Sprint(want) {
			t.Fatalf("round %d: from-search %v != full %v", round, got, want)
		}
	}
}

// Lọc trả chỉ số, nội dung lấy bằng ReadIDs: phải đúng từng dòng, kể cả qua ranh giới file và chỉ số thưa.
func TestSearchIDsThenReadIDs(t *testing.T) {
	mk := func(from, n int) *FileIndex {
		var b strings.Builder
		for i := from; i < from+n; i++ {
			lv := "INFO"
			if i%7 == 0 || i%1301 == 0 {
				lv = "ERROR"
			}
			fmt.Fprintf(&b, "2026-12-11T08:10:%02d.%03dZ  %s 1 --- [app] [t] c.e.X : msg %d %s\n\tat stack\n", i%60, i%1000, lv, i, strings.Repeat("x", 200))
		}
		ix, err := BuildIndex(writeTestFile(t, b.String()))
		if err != nil {
			t.Fatal(err)
		}
		return ix
	}
	s := NewSession("t", []*FileIndex{mk(0, 1500), mk(1500, 2500)}, make([]FileMeta, 2))
	ids, total, truncated, err := s.SearchFrom(0, "", "ERROR", 100000, context.Background())
	if err != nil || truncated || int(total) != len(ids) || len(ids) < 500 {
		t.Fatalf("ids=%d total=%d truncated=%v err=%v", len(ids), total, truncated, err)
	}
	for _, list := range [][]int64{ids, {0, 1301, 1499, 1500, 3999}} {
		got := s.ReadIDs(list)
		if len(got) != len(list) {
			t.Fatalf("got %d entries, want %d", len(got), len(list))
		}
		for i, e := range got {
			if e.Idx != list[i] || !strings.Contains(e.Raw, fmt.Sprintf("msg %d ", list[i])) {
				t.Fatalf("id %d: idx=%d raw=%.80q", list[i], e.Idx, e.Raw)
			}
		}
	}
	if got := s.ReadIDs([]int64{5, 3, 99999, -1}); len(got) != 2 {
		t.Fatalf("chỉ số lạ: got %d entries, want 2", len(got))
	}
}

// File live ghi thêm sau khi dựng index: tìm kiếm không được trả dòng mà session chưa đọc được.
func TestSearchStaysWithinIndex(t *testing.T) {
	line := "2026-12-11T08:10:00.000Z ERROR 1 --- [app] [t] c.e.X : boom\n"
	p := writeTestFile(t, line+line)
	ix, err := BuildIndex(p)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(strings.Repeat(line, 5)), 0o644); err != nil {
		t.Fatal(err)
	}
	ids, total, _, err := orIndexSession(ix).SearchFrom(0, "", "ERROR", 100, context.Background())
	if err != nil || fmt.Sprint(ids) != "[0 1]" || total != 2 {
		t.Fatalf("ids=%v total=%d err=%v", ids, total, err)
	}
}
