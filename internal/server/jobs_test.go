package server

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
	"testing/iotest"
	"time"

	"readlogs/internal/config"
	"readlogs/internal/logs"
	"readlogs/internal/s3x"
	"readlogs/internal/store"
)

type loadStorage struct {
	s3x.StorageClient
	get func(ctx context.Context, key string, try int) (io.Reader, error)

	mu    sync.Mutex
	tries map[string]int
}

func (f *loadStorage) Bucket() string { return "logs" }

func (f *loadStorage) GetObject(ctx context.Context, key string) (io.ReadCloser, int64, error) {
	f.mu.Lock()
	f.tries[key]++
	try := f.tries[key]
	f.mu.Unlock()
	r, err := f.get(ctx, key, try)
	if err != nil {
		return nil, 0, err
	}
	return io.NopCloser(r), -1, nil
}

func logArchive(t *testing.T, line string) []byte {
	t.Helper()
	var b bytes.Buffer
	gz := gzip.NewWriter(&b)
	tw := tar.NewWriter(gz)
	if err := tw.WriteHeader(&tar.Header{Name: "app.log", Mode: 0o644, Size: int64(len(line))}); err != nil {
		t.Fatal(err)
	}
	tw.Write([]byte(line))
	tw.Close()
	gz.Close()
	return b.Bytes()
}

func newLoadTest(t *testing.T, n int, get func(ctx context.Context, key string, try int) (io.Reader, error)) (*App, *loadStorage, []ScanFile) {
	t.Helper()
	old := retryDelay
	retryDelay = time.Millisecond
	t.Cleanup(func() { retryDelay = old })
	st, err := store.New(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	a := &App{cfg: &config.Config{}, st: st, jobs: map[string]*Job{}, sessions: map[string]*logs.Session{}}
	files := make([]ScanFile, n)
	for i := range files {
		files[i] = ScanFile{Key: fmt.Sprintf("2026-09-30/app_2026-09-30_%02d-00.tar.gz", i), Date: "2026-09-30", Hour: i}
	}
	return a, &loadStorage{get: get, tries: map[string]int{}}, files
}

func run(a *App, c s3x.StorageClient, files []ScanFile) *Job {
	ctx, cancel := context.WithCancel(context.Background())
	job := &Job{Status: "running", cancel: cancel}
	a.runJob(ctx, job, c, files)
	return job
}

// 8 lượt tải phải chạy cùng lúc, và log vẫn theo đúng thứ tự dù file đầu về sau cùng.
func TestRunJobLoadsInParallelAndKeepsOrder(t *testing.T) {
	data := logArchive(t, "2026-09-30T07:00:00.000Z  INFO 1 --- [app] [t-1] c.e.A : x\n")
	var started sync.WaitGroup
	started.Add(loadWorkers)
	a, c, files := newLoadTest(t, loadWorkers, func(_ context.Context, key string, _ int) (io.Reader, error) {
		started.Done()
		all := make(chan struct{})
		go func() { started.Wait(); close(all) }()
		select {
		case <-all:
		case <-time.After(5 * time.Second):
			return nil, errors.New("không chạy song song")
		}
		if strings.Contains(key, "_00-00") {
			time.Sleep(50 * time.Millisecond)
		}
		return bytes.NewReader(data), nil
	})
	job := run(a, c, files)
	if job.Status != "done" || job.Done != len(files) || job.BytesDone != int64(len(data)*len(files)) {
		t.Fatalf("job = %+v", job)
	}
	for i, m := range a.sessions[job.SessionID].Meta {
		if want := store.CacheKey("logs", files[i].Key); m.Key != want {
			t.Errorf("vị trí %d = %s, muốn %s", i, m.Key, want)
		}
	}
}

// Đứt mạng giữa chừng thì tải lại (không đếm byte 2 lần); archive hỏng thì không tải lại.
func TestRunJobRetriesOnlyNetworkErrors(t *testing.T) {
	data := logArchive(t, "2026-09-30T07:00:00.000Z  INFO 1 --- [app] [t-1] c.e.A : x\n")
	a, c, files := newLoadTest(t, 3, func(_ context.Context, key string, try int) (io.Reader, error) {
		switch {
		case strings.Contains(key, "_01-00"):
			return strings.NewReader("not gzip"), nil
		case strings.Contains(key, "_02-00"):
			return nil, errors.New("connection refused")
		case try == 1:
			return io.MultiReader(bytes.NewReader(data[:20]), iotest.ErrReader(io.ErrUnexpectedEOF)), nil
		}
		return bytes.NewReader(data), nil
	})
	job := run(a, c, files)
	if job.Status != "done" || job.Done != 3 || len(job.Errors) != 2 {
		t.Fatalf("job = %+v", job)
	}
	if want := int64(len(data) + len("not gzip")); job.BytesDone != want {
		t.Errorf("BytesDone = %d, muốn %d", job.BytesDone, want)
	}
	for i, want := range []int{2, 1, loadAttempts} {
		if got := c.tries[files[i].Key]; got != want {
			t.Errorf("%s: %d lần tải, muốn %d", files[i].Key, got, want)
		}
	}
}

func TestRunJobCancelStopsAllWorkers(t *testing.T) {
	began := make(chan struct{}, 100)
	a, c, files := newLoadTest(t, 20, func(ctx context.Context, _ string, _ int) (io.Reader, error) {
		began <- struct{}{}
		<-ctx.Done()
		return nil, ctx.Err()
	})
	ctx, cancel := context.WithCancel(context.Background())
	go func() { <-began; cancel() }()
	job := &Job{Status: "running", cancel: cancel}
	a.runJob(ctx, job, c, files)
	if job.Status != "canceled" || len(job.Errors) != 0 || len(c.tries) > loadWorkers {
		t.Fatalf("job = %+v, đã mở %d file", job, len(c.tries))
	}
}
