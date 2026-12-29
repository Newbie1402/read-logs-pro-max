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
