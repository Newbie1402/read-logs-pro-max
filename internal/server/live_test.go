package server

import (
	"testing"
	"time"

	"readlogs/internal/dozzle"
)

func TestFeedUsage(t *testing.T) {
	f := &liveFeed{}
	f.setContainers([]dozzle.Container{{ID: "a", CPULimit: 2, MemoryLimit: 100}, {ID: "b", CPULimit: 1}})
	if f.usage() != nil {
		t.Fatal("chưa có số đo phải trả nil")
	}
	f.addStat(dozzle.Stat{ID: "a", CPU: 10, MemoryUsage: 40})
	f.addStat(dozzle.Stat{ID: "b", CPU: 5, MemoryUsage: 2})
	f.addStat(dozzle.Stat{ID: "khac", CPU: 99, MemoryUsage: 99})
	u := f.usage()
	if u["cpu"] != 15 || u["cpuLimit"] != 3 || u["memoryUsage"] != 42 || u["memoryLimit"] != 0 {
		t.Fatalf("usage = %v", u)
	}
	f.statAt = time.Now().Add(-time.Minute)
	if f.usage() != nil {
		t.Fatal("số đo cũ phải bị bỏ")
	}
}

func TestFeedVersions(t *testing.T) {
	const hash = "8690c25d21edb5d60c3aa56b70d8d774b669013c"
	for image, want := range map[string]string{
		"ghcr.io/x/hub:v1.8.62-" + hash:         "v1.8.62-8690c25",
		"localhost:5000/hub:1.2@sha256:" + hash: "1.2",
		"localhost:5000/hub":                    "hub",
		"hub@sha256:" + hash:                    "sha256:8690c25",
	} {
		if got := imageTag(image); got != want {
			t.Errorf("imageTag(%q) = %q, muốn %q", image, got, want)
		}
	}
	f := &liveFeed{}
	f.setContainers([]dozzle.Container{{ID: "a", Image: "x:2"}, {ID: "b", Image: "x:1"}, {ID: "c", Image: "x:2"}})
	if tags, images := f.versions(); tags != "1 + 2" || images != "x:1\nx:2" {
		t.Fatalf("versions = %q, %q", tags, images)
	}
}
