package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

var dir string
var b64 = base64.RawURLEncoding

const local = "127.0.0.1:17452"
const pluginHost = "localhost:17452"
const maxBytes = 12 << 20

func path(file string) string { return filepath.Join(dir, file) }
func random(size int) string {
	b := make([]byte, size)
	if _, e := rand.Read(b); e != nil {
		panic(e)
	}
	return b64.EncodeToString(b)
}
func equal(a, b string) bool {
	return len(a) > 0 && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func fail(e error) {
	if e != nil {
		fmt.Fprintln(os.Stderr, "Figma Link ·", e)
		os.Exit(1)
	}
}
func reply(w http.ResponseWriter, status int, m M) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(m)
}
func save(file string, v any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(dir, ".save-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(b)
	ec := f.Close()
	if e != nil {
		return e
	}
	if ec != nil {
		return ec
	}
	return os.Rename(f.Name(), path(file))
}
func load(file string, v any) error {
	b, e := os.ReadFile(path(file))
	if e != nil {
		return e
	}
	return json.Unmarshal(b, v)
}
func lock(file string) (*os.File, error) {
	f, e := os.OpenFile(path(file), os.O_CREATE|os.O_RDWR, 0600)
	if e != nil {
		return nil, e
	}
	if e = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); e != nil {
		f.Close()
		return nil, errors.New("助手已在运行，请使用原窗口")
	}
	return f, nil
}
func issue() (tls.Certificate, error) {
	var pair struct{ Cert, Key []byte }
	if err := load("tls.json", &pair); os.IsNotExist(err) {
		k, e := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if e != nil {
			return tls.Certificate{}, e
		}
		serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
		t := &x509.Certificate{SerialNumber: serial, Subject: pkix.Name{CommonName: "figma-link.local"}, DNSNames: []string{"figma-link.local"}, NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(2, 0, 0), KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth}}
		pair.Cert, e = x509.CreateCertificate(rand.Reader, t, t, k.Public(), k)
		if e != nil {
			return tls.Certificate{}, e
		}
		pair.Key, e = x509.MarshalPKCS8PrivateKey(k)
		if e != nil {
			return tls.Certificate{}, e
		}
		if e = save("tls.json", pair); e != nil {
			return tls.Certificate{}, e
		}
	} else if err != nil {
		return tls.Certificate{}, err
	}
	k, e := x509.ParsePKCS8PrivateKey(pair.Key)
	if e != nil {
		return tls.Certificate{}, e
	}
	return tls.Certificate{Certificate: [][]byte{pair.Cert}, PrivateKey: k}, nil
}
func digest(d []byte) string { b := sha256.Sum256(d); return b64.EncodeToString(b[:]) }

type target struct{ Addr, Pin, Token string }

func (t target) check() error {
	host, port, e := net.SplitHostPort(t.Addr)
	n, _ := strconv.Atoi(port)
	ip := net.ParseIP(host)
	if e != nil || ip.To4() == nil || !ip.IsPrivate() || n < 1024 || n > 65535 || len(t.Pin) != 43 || len(t.Token) < 24 {
		return errors.New("配对信息无效，请复制完整的一行内网配对码")
	}
	return nil
}
func (t target) client() *http.Client { return t.deviceClient(nil) }
func (t target) deviceClient(device *tls.Certificate) *http.Client {
	// The pairing ticket conveys the exact self-signed leaf fingerprint out of band.
	cfg := &tls.Config{MinVersion: tls.VersionTLS13, ServerName: "figma-link.local", InsecureSkipVerify: true, VerifyConnection: func(s tls.ConnectionState) error {
		if len(s.PeerCertificates) != 1 || !equal(digest(s.PeerCertificates[0].Raw), t.Pin) {
			return errors.New("开发机证书有变化，请重新配对")
		}
		roots := x509.NewCertPool()
		roots.AddCert(s.PeerCertificates[0])
		_, err := s.PeerCertificates[0].Verify(x509.VerifyOptions{Roots: roots, DNSName: "figma-link.local"})
		return err
	}}
	if device != nil {
		cfg.Certificates = []tls.Certificate{*device}
	}
	return &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{TLSClientConfig: cfg, Proxy: nil, IdleConnTimeout: 40 * time.Second, MaxConnsPerHost: 12}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}
func (t target) send(client *http.Client, route string, m M) (M, int) {
	raw, e := json.Marshal(m)
	if e != nil {
		return M{}, 400
	}
	r, e := http.NewRequest("POST", "https://"+t.Addr+route, bytes.NewReader(raw))
	if e != nil {
		return M{}, 503
	}
	if t.Token != "" {
		r.Header.Set("Authorization", "Bearer "+t.Token)
	}
	r.Header.Set("Content-Type", "application/json")
	res, e := client.Do(r)
	if e != nil {
		return M{"error": "无法连接开发机，请检查办公网络、地址与证书"}, 503
	}
	defer res.Body.Close()
	var out M
	if json.NewDecoder(io.LimitReader(res.Body, maxBytes)).Decode(&out) != nil {
		return M{}, 502
	}
	return out, res.StatusCode
}
func useCode(code string) error {
	fields := strings.Split(strings.TrimSpace(code), "~")
	if len(fields) != 4 || fields[0] != "FL1" {
		return errors.New("请粘贴以 FL1 开头的完整开发机配对码")
	}
	t := target{fields[1], fields[2], fields[3]}
	if e := t.check(); e != nil {
		return e
	}
	m, status := t.send(t.client(), "/pair", M{})
	if status != 200 || str(m, "token") == "" {
		if status == 503 {
			return errors.New(str(m, "error"))
		}
		return errors.New("配对码无效、已使用或过期，请在开发机重新生成")
	}
	t.Token = str(m, "token")
	return save("remote.json", t)
}

type ticket struct {
	Hash  string
	Until time.Time
}
type gateway struct {
	personal *personal
	mu       sync.Mutex
	h        *hub
	token    string
	remote   *target
	client   *http.Client
	lan      bool
}

func (g *gateway) accept(code string) (M, int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var t ticket
	if load("ticket.json", &t) != nil || !equal(t.Hash, digest([]byte(code))) || time.Now().After(t.Until) {
		return M{}, 401
	}
	newToken := random(32)
	if os.Remove(path("ticket.json")) != nil || save("peer.json", digest([]byte(newToken))) != nil {
		return M{}, 500
	}
	g.h.mu.Lock()
	for k := range g.h.sessions {
		g.h.drop(k)
	}
	g.h.specs = map[string]snapshot{}
	g.h.mu.Unlock()
	return M{"token": newToken}, 200
}
func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if r.URL.RawQuery != "" || r.URL.RawPath != "" || r.URL.IsAbs() || r.Header.Get("Upgrade") != "" {
		reply(w, 400, M{})
		return
	}
	origin := r.Header.Get("Origin")
	if g.lan {
		if origin != "" {
			reply(w, 403, M{})
			return
		}
	} else {
		if ((g.personal != nil && r.Host != personalHost && r.Host != "localhost:17453") || (g.personal == nil && r.Host != local && r.Host != pluginHost)) || (origin != "" && origin != "null" && origin != "https://www.figma.com" && origin != "https://figma.com") {
			reply(w, 403, M{})
			return
		}
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
	}
	if r.Method != "POST" || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		reply(w, 400, M{})
		return
	}
	if g.lan && desktopDevice(r.TLS) {
		if p == "/pair" {
			reply(w, 403, M{})
			return
		}
	} else {
		key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || len(key) > 128 {
			reply(w, 401, M{})
			return
		}
		if g.lan {
			if p == "/pair" {
				m, code := g.accept(key)
				reply(w, code, m)
				return
			}
			var hash string
			if load("peer.json", &hash) != nil || !equal(hash, digest([]byte(key))) {
				reply(w, 401, M{})
				return
			}
		} else if !equal(g.token, key) {
			reply(w, 401, M{})
			return
		}
	}
	v3 := p == "/v3/sync" || p == "/v3/result"
	if v3 && (!g.lan || !desktopDevice(r.TLS)) {
		reply(w, 403, M{})
		return
	}
	pluginDesign := g.personal != nil && (p == "/design" || p == "/targets" || p == "/media")
	if !pluginDesign && !v3 && p != "/poll" && p != "/result" && p != "/leave" && p != "/state" {
		reply(w, 404, M{})
		return
	}
	var m M
	size := int64(65536)
	if p == "/result" || v3 {
		size = maxBytes
	}
	if e := json.NewDecoder(http.MaxBytesReader(w, r.Body, size)).Decode(&m); e != nil {
		reply(w, 400, M{})
		return
	}
	var data M
	var status int
	if p == "/v3/sync" {
		data, status = g.h.personalPoll(m)
	} else if p == "/v3/result" {
		m["session"] = macChannel
		data, status = g.h.plugin(p, m)
	} else if g.personal != nil {
		data, status = g.personal.plugin(p, m)
	} else if g.remote != nil {
		data, status = g.remote.send(g.client, p, m)
		if status == 401 {
			status = 403
		}
	} else {
		data, status = g.h.plugin(p, m)
	}
	reply(w, status, data)
}
func server(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadTimeout: 15 * time.Second, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 190 * time.Second, IdleTimeout: 35 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0)}
}
func unix(h *hub) (net.Listener, error) {
	os.Remove(path("hub.sock"))
	l, e := net.Listen("unix", path("hub.sock"))
	if e != nil {
		return nil, e
	}
	go server(http.HandlerFunc(h.control)).Serve(l)
	return l, nil
}
func serve() error {
	lk, e := lock("hub.lock")
	if e != nil {
		return e
	}
	defer lk.Close()
	var address string
	if e = load("listen.json", &address); e != nil {
		return errors.New("请先用 pair 完成设置")
	}
	cert, e := issue()
	if e != nil {
		return e
	}
	cfg := &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13, SessionTicketsDisabled: true}
	if _, err := os.Stat(path("desktop-trust.json")); err == nil {
		cfg.ClientAuth = tls.RequestClientCert
	}
	l, e := tls.Listen("tcp4", address, cfg)
	if e != nil {
		return e
	}
	defer l.Close()
	h := newHub()
	ctrl, e := unix(h)
	if e != nil {
		return e
	}
	defer ctrl.Close()
	go func() { <-h.exit; l.Close() }()
	err := server(&gateway{lan: true, h: h}).Serve(l)
	if errors.Is(err, net.ErrClosed) {
		return nil
	}
	return err
}

var controlClient = &http.Client{Timeout: 170 * time.Second, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "unix", path("hub.sock"))
}}}

func control(route string, a M) (M, error) {
	b, _ := json.Marshal(a)
	r, e := controlClient.Post("http://local"+route, "application/json", bytes.NewReader(b))
	if e != nil {
		return nil, e
	}
	defer r.Body.Close()
	var v M
	e = json.NewDecoder(io.LimitReader(r.Body, maxBytes)).Decode(&v)
	return v, e
}

var startLock sync.Mutex

func ensure() bool {
	startLock.Lock()
	defer startLock.Unlock()
	if _, e := os.Stat(path("listen.json")); e != nil {
		return false
	}
	if _, e := control("/call", M{"op": "status", "args": M{}}); e == nil {
		return true
	}
	exe, e := os.Executable()
	if e != nil {
		return false
	}
	c := exec.Command(exe, "serve")
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	c.Env = []string{"HOME=" + os.Getenv("HOME"), "PATH=/usr/bin:/bin"}
	c.Dir = dir
	if c.Start() != nil {
		return false
	}
	c.Process.Release()
	for i := 0; i < 18; i++ {
		time.Sleep(100 * time.Millisecond)
		if _, e := control("/call", M{"op": "status", "args": M{}}); e == nil {
			return true
		}
	}
	return false
}
func pair() error {
	var address string
	if load("listen.json", &address) != nil {
		ips, _ := net.InterfaceAddrs()
		var options []string
		for _, a := range ips {
			if x, ok := a.(*net.IPNet); ok && x.IP.To4() != nil && x.IP.IsPrivate() {
				options = append(options, x.IP.String())
			}
		}
		if len(options) == 0 {
			return errors.New("没有可用的内网 IPv4")
		}
		ip := os.Getenv("FIGMA_LINK_BIND")
		if ip == "" {
			var lan []string
			interfaces, _ := net.Interfaces()
			for _, it := range interfaces {
				if !(strings.HasPrefix(it.Name, "en") || strings.HasPrefix(it.Name, "eth") || strings.HasPrefix(it.Name, "wl")) {
					continue
				}
				addrs, _ := it.Addrs()
				for _, addr := range addrs {
					if x, ok := addr.(*net.IPNet); ok && x.IP.To4() != nil && x.IP.IsPrivate() {
						lan = append(lan, x.IP.String())
					}
				}
			}
			if len(lan) == 1 {
				ip = lan[0]
			}
		}
		if ip == "" && len(options) > 1 {
			fmt.Println("本机内网 IP", strings.Join(options, " / "))
			fmt.Print("请输入 Mac 可达的开发机内网 IP > ")
			ip = readLine()
		}
		if ip == "" {
			ip = options[0]
		}
		if net.ParseIP(ip).To4() == nil || !net.ParseIP(ip).IsPrivate() {
			return errors.New("只接受本机内网 IPv4")
		}
		l, e := net.Listen("tcp4", ip+":0")
		if e != nil {
			return e
		}
		address = l.Addr().String()
		l.Close()
		if e := save("listen.json", address); e != nil {
			return e
		}
	}
	cert, e := issue()
	if e != nil {
		return e
	}
	if !ensure() {
		return errors.New("无法启动服务，检查内网地址或运行 figma-link serve 查看详情")
	}
	code := random(24)
	if e := save("ticket.json", ticket{digest([]byte(code)), time.Now().Add(10 * time.Minute)}); e != nil {
		return e
	}
	fmt.Printf("开发机已就绪，Mac 需能访问 %s 。配对码 10 分钟内有效，仅在自己的 Mac 使用。新配对成功后旧设备失效。\nFL1~%s~%s~%s\n", address, address, digest(cert.Certificate[0]), code)
	return nil
}

var reader = bufio.NewReader(os.Stdin)

func readLine() string { v, _ := reader.ReadString('\n'); return strings.TrimSpace(v) }
func mac(reconfigure bool) error {
	lk, e := lock("mac.lock")
	if e != nil {
		return e
	}
	defer lk.Close()
	l, e := net.Listen("tcp4", local)
	if e != nil {
		return fmt.Errorf("本机 17452 已被占用，请检查是否已有连接助手运行")
	}
	defer l.Close()
	var t target
	var mode string
	if load("mode.json", &mode) != nil || reconfigure {
		fmt.Println("使用远程开发机时，请粘贴终端里的 FL1 配对码。使用本机 Codex 请输入 local。")
		for {
			fmt.Print("接入方式 > ")
			line, readErr := reader.ReadString('\n')
			s := strings.Join(strings.Fields(line), "")
			if readErr != nil && s == "" {
				return errors.New("未收到配对码，已停止。")
			}
			if s == "local" {
				mode = "local"
				break
			}
			if e = useCode(s); e == nil {
				mode = "remote"
				break
			}
			if readErr != nil {
				return e
			}
			fmt.Println("Figma Link ·", e)
			fmt.Println("可直接重试。若需新码，请在 VS Code 远程终端执行 ~/.figma-link/figma-link pair。按 Control+C 退出。")
		}
		if e = save("mode.json", mode); e != nil {
			return e
		}
		os.Remove(path("plugin.json"))
	}
	var token string
	if load("plugin.json", &token) != nil || len(token) < 20 {
		token = random(18)
		if e := save("plugin.json", token); e != nil {
			return e
		}
	}
	h := newHub()
	g := &gateway{h: h, token: token}
	if mode == "remote" {
		if load("remote.json", &t) != nil || t.check() != nil {
			return errors.New("请使用重新配对脚本")
		}
		g.remote = &t
		g.client = t.client()
		fmt.Println("开发机模式 ·", t.Addr)
	} else {
		ctrl, e := unix(h)
		if e != nil {
			return e
		}
		defer ctrl.Close()
		fmt.Println("Mac 本机模式")
		if runtime.GOOS == "darwin" {
			if err := installMCP(); err != nil {
				fmt.Println("Codex 配置提示", err)
			}
		}
	}
	if runtime.GOOS == "darwin" {
		exec.Command("/usr/bin/open", "-a", "Figma").Run()
	}
	fmt.Println("在 Figma 文件中启动 Figma Link。首次连接请输入下方本机码，请勿发送或截图分享。")
	fmt.Println(token)
	fmt.Println("本窗口保持开启，Control+C 停止。请在画布中明确选择规范稿或设计稿。")
	go func() {
		last := ""
		for {
			var v M
			status := 200
			if mode == "remote" {
				v, status = t.send(g.client, "/state", M{})
			} else {
				v, status = h.plugin("/state", M{})
			}
			line := "连接中断，正在重试。请检查办公网络和开发机服务。"
			if status == 401 {
				line = "配对已失效。请使用重新配对脚本。"
			}
			if status == 200 {
				sessions, _ := v["sessions"].([]any)
				n := len(sessions)
				if rows, ok := v["sessions"].([]M); ok {
					n = len(rows)
				}
				st := "等待新会话"
				if v["mcpOnline"] == true {
					st = "在线"
				}
				line = fmt.Sprintf("连接正常 · Codex %s · Figma 已连接 %d 个文件", st, n)
			}
			if last != line {
				fmt.Println(time.Now().Format("15:04:05"), line)
				last = line
			}
			time.Sleep(4 * time.Second)
		}
	}()
	go func() { <-h.exit; l.Close() }()
	err := server(g).Serve(l)
	if errors.Is(err, net.ErrClosed) {
		return nil
	}
	return err
}
func main() {
	syscall.Umask(0077)
	home, e := os.UserHomeDir()
	fail(e)
	dir = filepath.Join(home, ".figma-link")
	fail(os.MkdirAll(dir, 0700))
	fi, e := os.Lstat(dir)
	fail(e)
	if !fi.IsDir() || fi.Mode().Perm()&0077 != 0 {
		fail(errors.New("请确保 ~/.figma-link 是个人专用目录，权限为 0700"))
	}
	if runtime.GOOS == "darwin" || len(os.Args) > 1 && os.Args[1] == "personal" {
		if err := startPersonal(); err != nil {
			startupError(err)
			fail(err)
		}
		return
	}
	if len(os.Args) < 2 {
		fmt.Println("figma-link mac | pair | reconnect | mcp | install | status | design FILE.json | revoke | serve")
		return
	}
	switch os.Args[1] {
	case "app":
		fail(launchApp())
	case "app-worker":
		fail(appWorker())
	case "mac":
		fail(mac(false))
	case "reconnect":
		fail(mac(true))
	case "install":
		fail(installMCP())
	case "pair":
		fail(pair())
	case "serve":
		fail(serve())
	case "mcp":
		stdio()
	case "design":
		fail(submitDesign())
	case "status":
		v, e := control("/call", M{"op": "status", "args": M{}})
		fail(e)
		json.NewEncoder(os.Stdout).Encode(v)
	case "revoke":
		os.Remove(path("desktop-trust.json"))
		os.Remove(path("listen.json"))
		control("/shutdown", M{})
		for _, f := range []string{"ticket.json", "peer.json", "plugin.json", "remote.json", "mode.json"} {
			os.Remove(path(f))
		}
		fmt.Println("已撤销保存的配对。请同时关闭仍在运行的 Mac 助手。")
	default:
		fail(errors.New("未知命令"))
	}
}
