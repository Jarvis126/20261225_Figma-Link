package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Only certificates already enrolled by the owner of this development account are trusted.
// TLS 1.3 verifies proof of key possession. An arbitrary certificate is never a credential.
func desktopDevice(cs *tls.ConnectionState) bool {
	if cs == nil || cs.Version != tls.VersionTLS13 || len(cs.PeerCertificates) != 1 {
		return false
	}
	c := cs.PeerCertificates[0]
	var pin string
	return load("desktop-trust.json", &pin) == nil && equal(pin, digest(c.Raw)) && time.Now().After(c.NotBefore) && time.Now().Before(c.NotAfter)
}

//go:embed dashboard.html
var dashboard []byte

type profile struct{ Addr, Pin, Device string }
type console struct {
	mu                                 sync.Mutex
	key, origin, ui, exe, mode, folder string
	cfg                                profile
	problem                            string
	connected, started                 bool
	exit                               chan struct{}
	refresh                            chan struct{}
	once                               sync.Once
	h                                  *hub
	g                                  *gateway
	last                               M
	seen                               time.Time
}

func display(address string) {
	if runtime.GOOS == "darwin" {
		exec.Command("/usr/bin/open", address).Run()
	}
}
func launchApp() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	// Finder launches this supervisor with no Terminal window.
	for i := 0; i < 5; i++ {
		child := exec.Command(exe, "app-worker")
		err = child.Run()
		if err == nil {
			return nil
		}
		time.Sleep(time.Second * time.Duration(1<<i))
	}
	return err
}
func putFile(dst string, contents []byte, perm os.FileMode) error {
	if old, e := os.ReadFile(dst); e == nil && bytes.Equal(old, contents) {
		return os.Chmod(dst, perm)
	}
	f, e := os.CreateTemp(filepath.Dir(dst), ".link-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(contents)
	if e == nil {
		e = f.Chmod(perm)
	}
	ec := f.Close()
	if e != nil {
		return e
	}
	if ec != nil {
		return ec
	}
	return os.Rename(f.Name(), dst)
}
func (a *console) install(resource string) error {
	if err := os.MkdirAll(a.folder, 0700); err != nil {
		return err
	}
	var token string
	if load("plugin.json", &token) != nil || len(token) != 24 {
		token = random(18)
		if err := save("plugin.json", token); err != nil {
			return err
		}
	}
	if _, err := b64.DecodeString(token); err != nil {
		return err
	}
	for _, name := range []string{"manifest.json", "code.js", "ui.html"} {
		b, err := os.ReadFile(filepath.Join(resource, "Plugin", name))
		if err != nil {
			return err
		}
		if name == "ui.html" {
			if bytes.Count(b, []byte("__LOCAL_LINK_SECRET__")) != 1 {
				return errors.New("plugin mismatch")
			}
			b = bytes.Replace(b, []byte("__LOCAL_LINK_SECRET__"), []byte(token), 1)
		}
		if err = putFile(filepath.Join(a.folder, name), b, 0600); err != nil {
			return err
		}
	}
	a.g = &gateway{h: a.h, token: token}
	return nil
}
func (a *console) configure() string {
	switch a.mode {
	case "desktop":
		// The existing official desktop bridge stores the local Mac identity here.
		// Never transmit or copy that identity into the app or the installed plugin.
		home, _ := os.UserHomeDir()
		pem := filepath.Join(home, "Library", "Application Support", "EXMini-Codex-v3", "mac-identity.pem")
		st, e := os.Lstat(pem)
		if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 {
			return "device"
		}
		pair, e := tls.LoadX509KeyPair(pem, pem)
		if e != nil || len(pair.Certificate) != 1 || !equal(a.cfg.Device, digest(pair.Certificate[0])) {
			return "device"
		}
		leaf, e := x509.ParseCertificate(pair.Certificate[0])
		if e != nil || time.Now().Before(leaf.NotBefore) || time.Now().After(leaf.NotAfter) {
			return "cert"
		}
		t := target{Addr: a.cfg.Addr, Pin: a.cfg.Pin}
		test := t
		test.Token = strings.Repeat("x", 24)
		if test.check() != nil {
			return "profile"
		}
		a.g.client = t.deviceClient(&pair)
		a.g.remote = &t
	case "remote":
		var t target
		if load("remote.json", &t) != nil || t.check() != nil {
			return "profile"
		}
		a.g.remote = &t
		a.g.client = t.client()
	case "local":
		// Keep a stable executable for Codex even if the downloaded app moves.
		stable := filepath.Join(filepath.Dir(a.folder), "figma-link")
		bin, e := os.ReadFile(a.exe)
		if e != nil || putFile(stable, bin, 0700) != nil {
			return "config"
		}
		c := exec.Command(stable, "install")
		if c.Run() != nil {
			return "config"
		}
		l, e := unix(a.h)
		if e != nil {
			return "config"
		}
		go func() { <-a.exit; l.Close() }()
	default:
		return "choose"
	}
	return ""
}
func (a *console) state() M {
	a.mu.Lock()
	defer a.mu.Unlock()
	var docs []M
	if rows, ok := a.last["sessions"].([]any); ok {
		for _, r := range rows {
			if d, ok := r.(M); ok {
				docs = append(docs, d)
			}
		}
	} else if rows, ok := a.last["sessions"].([]M); ok {
		docs = rows
	}
	clean := []M{}
	for _, d := range docs {
		clean = append(clean, M{"role": d["role"], "file": d["file"], "page": d["page"], "busy": d["busy"], "age": d["ageSeconds"]})
	}
	return M{"mode": a.mode, "problem": a.problem, "mac": a.started, "connected": a.connected, "mcp": a.connected && a.last["mcpOnline"] == true, "sessions": clean, "updated": a.seen.Format("15:04:05")}
}
func (a *console) update(err string, v M) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.problem = err
	a.connected = err == ""
	a.last = v
	a.seen = time.Now()
}
func (a *console) wait(d time.Duration) bool {
	select {
	case <-a.exit:
		return false
	case <-a.refresh:
	case <-time.After(d):
	}
	return true
}
func (a *console) monitor() {
	var lockfile *os.File
	var l net.Listener
	for {
		var err error
		lockfile, err = lock("mac.lock")
		if err == nil {
			l, err = net.Listen("tcp4", local)
			if err == nil {
				break
			}
			lockfile.Close()
		}
		a.update("occupied", nil)
		if !a.wait(3 * time.Second) {
			return
		}
	}
	defer lockfile.Close()
	defer l.Close()
	for {
		a.mu.Lock()
		why := a.configure()
		a.mu.Unlock()
		if why == "" {
			break
		}
		a.update(why, nil)
		if !a.wait(6 * time.Second) {
			return
		}
	}
	srv := server(a.g)
	go func() {
		if err := srv.Serve(l); err != nil && !errors.Is(err, net.ErrClosed) && !errors.Is(err, http.ErrServerClosed) {
			a.update("occupied", nil)
		}
	}()
	defer srv.Close()
	a.mu.Lock()
	a.started = true
	a.mu.Unlock()
	for {
		var v M
		var status int
		if a.g.remote == nil {
			v, status = a.h.plugin("/state", M{})
		} else {
			v, status = a.g.remote.send(a.g.client, "/state", M{})
		}
		if status == 200 {
			a.update("", v)
		} else if status == 401 || status == 403 {
			a.update("denied", nil)
		} else {
			a.update("offline", nil)
		}
		if !a.wait(2500 * time.Millisecond) {
			return
		}
	}
}
func (a *console) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
	if "http://"+r.Host != a.origin || r.URL.IsAbs() || r.URL.RawQuery != "" || r.URL.RawPath != "" {
		http.NotFound(w, r)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(dashboard)
		return
	}
	if r.Method != "POST" || r.Header.Get("Origin") != a.origin || !equal(r.Header.Get("X-Link-Session"), a.key) {
		reply(w, 403, M{})
		return
	}
	switch r.URL.Path {
	case "/state":
		reply(w, 200, a.state())
		return
	case "/retry":
		select {
		case a.refresh <- struct{}{}:
		default:
		}
	case "/finder", "/figma":
		if runtime.GOOS == "darwin" {
			args := []string{"-a", "Figma"}
			if r.URL.Path == "/finder" {
				args = []string{"-R", filepath.Join(a.folder, "manifest.json")}
			}
			if exec.Command("/usr/bin/open", args...).Run() != nil {
				reply(w, 400, M{"error": "打开失败，请检查 Figma 是否安装。"})
				return
			}
		}
	case "/local":
		a.mu.Lock()
		if a.mode != "choose" || a.started {
			a.mu.Unlock()
			reply(w, 409, M{})
			return
		}
		if save("mode.json", "local") != nil {
			a.mu.Unlock()
			reply(w, 500, M{})
			return
		}
		a.mode = "local"
		a.mu.Unlock()
		select {
		case a.refresh <- struct{}{}:
		default:
		}
	case "/quit":
		a.once.Do(func() { go func() { time.Sleep(300 * time.Millisecond); close(a.exit) }() })
	default:
		http.NotFound(w, r)
		return
	}
	reply(w, 200, M{"ok": true})
}
func appWorker() error {
	lk, e := lock("console.lock")
	if e != nil {
		var address string
		if load("console-url.json", &address) == nil {
			u, err := url.Parse(address)
			if err == nil && u.Scheme == "http" && u.Hostname() == "127.0.0.1" && u.User == nil {
				display(address)
			}
		}
		return nil
	}
	defer lk.Close()
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	home, e := os.UserHomeDir()
	if e != nil {
		return e
	}
	resource := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Resources")
	if runtime.GOOS != "darwin" && os.Getenv("LINK_TEST_RESOURCES") != "" {
		resource = os.Getenv("LINK_TEST_RESOURCES")
	}
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return e
	}
	defer l.Close()
	a := &console{key: random(24), origin: "http://" + l.Addr().String(), h: newHub(), exit: make(chan struct{}), refresh: make(chan struct{}, 1), exe: exe, problem: "starting", folder: filepath.Join(home, "Library", "Application Support", "Figma Link", "Plugin")}
	data, err := os.ReadFile(filepath.Join(resource, "profile.json"))
	switch {
	case err == nil:
		if json.Unmarshal(data, &a.cfg) != nil {
			return fmt.Errorf("profile invalid")
		}
		a.mode = "desktop"
	case os.IsNotExist(err):
		if load("mode.json", &a.mode) != nil {
			a.mode = "choose"
		}
	default:
		return err
	}
	if err := a.install(resource); err != nil {
		a.problem = "install"
	} else {
		go a.monitor()
	}
	address := a.origin + "/#" + a.key
	if e = save("console-url.json", address); e != nil {
		return e
	}
	defer os.Remove(path("console-url.json"))
	srv := server(a)
	go srv.Serve(l)
	display(address)
	select {
	case <-a.exit:
	case <-a.h.exit:
	}
	srv.Close()
	return nil
}
