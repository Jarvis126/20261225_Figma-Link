package main

import (
	"errors"
	"fmt"
	"os"
	"time"
)

// The signal is an empty file in the private data directory. It carries no
// command, URL or window argument. Only a running assistant can acknowledge it.
const reopenSignal = "personal-reopen"

func reopenPending() (bool, error) {
	fi, err := os.Lstat(path(reopenSignal))
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !fi.Mode().IsRegular() || fi.Size() != 0 || fi.Mode().Perm()&0077 != 0 {
		return false, errors.New("窗口唤起文件异常，请检查 ~/.figma-link/personal-reopen")
	}
	return true, nil
}

func acquirePersonal(background bool) (*os.File, error) {
	// A foreground launch can race the login item. Do not discard a new
	// request arriving after we have obtained the lock.
	stale, signalErr := reopenPending()
	lk, err := lock("personal.lock")
	if err == nil {
		if signalErr != nil {
			lk.Close()
			return nil, signalErr
		}
		// A failed launch against an older version can leave a pending signal.
		if stale {
			if err := os.Remove(path(reopenSignal)); err != nil && !os.IsNotExist(err) {
				lk.Close()
				return nil, fmt.Errorf("无法清理上次的窗口唤起请求，请检查 ~/.figma-link 的访问权限：%w", err)
			}
		}
		return lk, nil
	}
	var fileErr *os.PathError
	if errors.As(err, &fileErr) {
		return nil, fmt.Errorf("无法打开助手运行锁，请检查 ~/.figma-link 的访问权限：%w", err)
	}
	if background {
		return nil, nil
	}

	// Coalesce simultaneous foreground launches. Never consult a saved
	// management URL: it may be stale, or lead to a browser-based version.
	name := path(reopenSignal)
	f, err := os.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err == nil {
		err = f.Close()
	}
	if err != nil && !os.IsExist(err) {
		return nil, fmt.Errorf("无法请求显示助手窗口，请检查 ~/.figma-link 的访问权限：%w", err)
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if pending, err := reopenPending(); err != nil {
			return nil, fmt.Errorf("无法检查助手窗口状态：%w", err)
		} else if !pending {
			return nil, nil
		}
		time.Sleep(40 * time.Millisecond)
	}
	// Leave the signal for the next lock holder. Removing it here would
	// falsely acknowledge other concurrent launches against a legacy app.
	return nil, errors.New("已有 Figma Link 正在运行或未响应。请在菜单栏 FL 中退出，或在旧版「连接管理 → 退出助手」后再打开新版。")
}

func (p *personal) watchReopen() {
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-p.a.exit:
			return
		case <-ticker.C:
			if pending, _ := reopenPending(); pending && os.Remove(path(reopenSignal)) == nil {
				p.open("files")
			}
		}
	}
}
