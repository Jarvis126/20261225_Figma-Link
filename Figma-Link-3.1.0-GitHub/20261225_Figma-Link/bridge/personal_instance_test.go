package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

func personalInstanceDir(t *testing.T) {
	t.Helper()
	old := dir
	dir = t.TempDir()
	t.Cleanup(func() { dir = old })
}

func TestPersonalInstanceReopen(t *testing.T) {
	personalInstanceDir(t)
	for _, name := range []string{"personal-url.json", reopenSignal} {
		if err := os.WriteFile(path(name), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	lk, err := acquirePersonal(true)
	if err != nil || lk == nil {
		t.Fatalf("background owner: lock=%v, err=%v", lk, err)
	}
	defer lk.Close()
	if other, err := acquirePersonal(true); err != nil || other != nil {
		t.Fatalf("duplicate background: lock=%v, err=%v", other, err)
	}
	if _, err := os.Lstat(path(reopenSignal)); !os.IsNotExist(err) {
		t.Fatalf("stale or unwanted background signal: %v", err)
	}

	p := &personal{a: &console{exit: make(chan struct{})}, show: make(chan string, 8)}
	done := make(chan struct{})
	go func() {
		defer close(done)
		p.watchReopen()
	}()
	defer func() {
		close(p.a.exit)
		select {
		case <-done:
		case <-time.After(time.Second):
			t.Error("watchReopen did not stop on exit")
		}
	}()
	for i := 0; i < 2; i++ {
		if other, err := acquirePersonal(false); err != nil || other != nil {
			t.Fatalf("duplicate foreground: lock=%v, err=%v", other, err)
		}
		select {
		case page := <-p.show:
			if page != "files" {
				t.Fatalf("unexpected page %q", page)
			}
		case <-time.After(time.Second):
			t.Fatal("foreground request did not reopen the window")
		}
	}
	if _, err := os.Stat(path("personal-url.json")); err != nil {
		t.Fatalf("legacy state removed: %v", err)
	}
}

func TestPersonalInstanceLegacy(t *testing.T) {
	personalInstanceDir(t)
	legacy, err := lock("personal.lock")
	if err != nil {
		t.Fatal(err)
	}
	defer legacy.Close()
	const config = "legacy configuration"
	if err := os.WriteFile(path("personal-url.json"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	if other, err := acquirePersonal(false); other != nil || err == nil ||
		!strings.Contains(err.Error(), "连接管理 → 退出助手") {
		t.Fatalf("expected guidance for legacy owner: lock=%v, err=%v", other, err)
	}
	if data, err := os.ReadFile(path("personal-url.json")); err != nil || string(data) != config {
		t.Fatalf("legacy config changed: %v", err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatal(err)
	}
	lk, err := acquirePersonal(false)
	if err != nil || lk == nil {
		t.Fatalf("relaunch after manual exit: lock=%v, err=%v", lk, err)
	}
	defer lk.Close()
	if _, err := os.Lstat(path(reopenSignal)); !os.IsNotExist(err) {
		t.Fatalf("pending signal was not cleared: %v", err)
	}
}

func TestPersonalInstanceLockError(t *testing.T) {
	personalInstanceDir(t)
	if err := os.Mkdir(path("personal.lock"), 0700); err != nil {
		t.Fatal(err)
	}
	if lk, err := acquirePersonal(true); lk != nil || err == nil {
		t.Fatalf("lock error treated as background duplicate: lock=%v, err=%v", lk, err)
	}
}

func TestPersonalInstanceRejectsUnexpectedSignal(t *testing.T) {
	personalInstanceDir(t)
	if err := os.Symlink(path("personal-url.json"), path(reopenSignal)); err != nil {
		t.Fatal(err)
	}
	if lk, err := acquirePersonal(false); lk != nil || err == nil {
		t.Fatalf("unexpected signal treated as a request: lock=%v, err=%v", lk, err)
	}
	if _, err := os.Readlink(path(reopenSignal)); err != nil {
		t.Fatalf("unexpected path removed: %v", err)
	}
	lk, err := lock("personal.lock")
	if err != nil {
		t.Fatalf("failed startup leaked lock: %v", err)
	}
	lk.Close()
}
