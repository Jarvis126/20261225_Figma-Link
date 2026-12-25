package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const callback = "http://127.0.0.1:17454/figma/callback"

var noNetwork = errors.New("Mac 无法访问 Figma 云端，请检查网络或使用本地插件")
var api = &http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{Proxy: nil}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

type grant struct {
	Client, Secret, Access, Refresh string
	Expire                          time.Time
}
type account struct {
	sync.Mutex
	grant
	errorText  string
	attempt    string
	authServer *http.Server
}

func vault(read bool, g *grant) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	const service = "com.figmalink.personal.cloud3"
	get := func() ([]byte, error) {
		return exec.Command("/usr/bin/security", "find-generic-password", "-s", service, "-a", "FigmaLink", "-w").Output()
	}
	if read {
		value, e := get()
		if e != nil {
			return e
		}
		raw, e := base64.RawStdEncoding.DecodeString(strings.TrimSpace(string(value)))
		if e != nil {
			return e
		}
		return json.Unmarshal(raw, g)
	}
	if g == nil {
		return exec.Command("/usr/bin/security", "delete-generic-password", "-s", service, "-a", "FigmaLink").Run()
	}
	raw, _ := json.Marshal(g)
	payload := base64.RawStdEncoding.EncodeToString(raw)
	cmd := exec.Command("/usr/bin/security", "-i")
	cmd.Stdin = strings.NewReader("add-generic-password -U -s " + service + " -a FigmaLink -w " + payload + "\n")
	if e := cmd.Run(); e == nil {
		if data, e := get(); e == nil && equal(strings.TrimSpace(string(data)), payload) {
			return nil
		}
	}
	return errors.New("无法保存至 Mac 钥匙串，请检查访问权限")
}
func exchange(g grant, form url.Values) (grant, error) {
	route := "token"
	if form.Get("refresh_token") != "" {
		route = "refresh"
	}
	req, _ := http.NewRequest("POST", "https://api.figma.com/v1/oauth/"+route, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(g.Client, g.Secret)
	r, e := api.Do(req)
	if e != nil {
		return grant{}, noNetwork
	}
	defer r.Body.Close()
	var d struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		Seconds int    `json:"expires_in"`
	}
	if r.StatusCode != 200 || json.NewDecoder(io.LimitReader(r.Body, 32768)).Decode(&d) != nil || d.Access == "" {
		return grant{}, errors.New("Figma 未完成授权，请核对 OAuth 应用和回调地址后重试")
	}
	g.Access = d.Access
	if d.Refresh != "" {
		g.Refresh = d.Refresh
	}
	g.Expire = time.Now().Add(time.Duration(d.Seconds) * time.Second)
	if e = vault(false, &g); e != nil {
		return grant{}, e
	}
	return g, nil
}
func (p *personal) authorize(m M) error {
	a := &p.account
	a.Lock()
	defer a.Unlock()
	g := grant{Client: strings.TrimSpace(str(m, "client")), Secret: strings.TrimSpace(str(m, "secret"))}
	if g.Client == "" && g.Secret == "" {
		g.Client, g.Secret = a.Client, a.Secret
	}
	if g.Client == "" || g.Secret == "" {
		return errors.New("该 Mac 尚未设置 OAuth 应用，可直接使用本地插件")
	}
	if a.authServer != nil {
		a.authServer.Close()
	}
	l, e := net.Listen("tcp4", "127.0.0.1:17454")
	if e != nil {
		return errors.New("无法打开本机授权回调，请稍后重试")
	}
	state, verifier := random(24), random(48)
	a.attempt = state
	a.errorText = ""
	h := server(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.Method != "GET" || r.Host != "127.0.0.1:17454" || r.URL.Path != "/figma/callback" || !equal(r.URL.Query().Get("state"), state) {
			http.NotFound(w, r)
			return
		}
		a.Lock()
		if !equal(a.attempt, state) {
			a.Unlock()
			http.NotFound(w, r)
			return
		}
		a.attempt = ""
		s := a.authServer
		defer func() { a.Unlock(); go s.Shutdown(context.Background()); p.open("connect") }()
		code := r.URL.Query().Get("code")
		if code == "" {
			a.errorText = "本次授权已取消。"
			fmt.Fprint(w, a.errorText)
			return
		}
		cred, e := exchange(g, url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {callback}, "code_verifier": {verifier}})
		if e != nil {
			a.errorText = e.Error()
			fmt.Fprint(w, a.errorText)
			return
		}
		save("cloud-configured", true)
		a.grant = cred
		a.errorText = ""
		p.resetCloud()
		fmt.Fprint(w, "授权已完成。请返回 Figma Link，现可关闭此页。")
	}))
	a.authServer = h
	go h.Serve(l)
	time.AfterFunc(4*time.Minute, func() {
		a.Lock()
		defer a.Unlock()
		if a.attempt == state {
			a.attempt = ""
			a.errorText = "授权已超时，请重试。"
			h.Close()
		}
	})
	display("https://www.figma.com/oauth?" + url.Values{"client_id": {g.Client}, "redirect_uri": {callback}, "state": {state}, "scope": {"file_content:read"}, "response_type": {"code"}, "code_challenge": {digest([]byte(verifier))}, "code_challenge_method": {"S256"}}.Encode())
	return nil
}
func (p *personal) resetCloud() {
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, f := range p.Files {
		f.cloudUntil = time.Time{}
		f.nextDiscovery = time.Time{}
		f.cloudProblem = ""
		f.epoch++
	}
	p.cache = map[string]memoryRead{}
}
func (p *personal) logout() error {
	a := &p.account
	a.Lock()
	defer a.Unlock()
	a.attempt = ""
	if a.authServer != nil {
		a.authServer.Close()
	}
	if a.Access != "" {
		if e := vault(false, nil); e != nil {
			return errors.New("请先允许访问钥匙串，再断开云端授权")
		}
	}
	os.Remove(path("cloud-configured"))
	a.grant = grant{}
	a.errorText = ""
	p.resetCloud()
	return nil
}
func (p *personal) cloud(key, id, op string, args M) (M, error) {
	a := &p.account
	a.Lock()
	defer a.Unlock()
	if a.Access == "" {
		if op == "branches" {
			return nil, errors.New("请先在连接管理开启云端只读授权，或手动添加分支链接")
		}
		return nil, needPlugin
	}
	if time.Until(a.Expire) < time.Minute {
		if a.Refresh == "" {
			return nil, errors.New("Figma 授权已失效，请重新授权")
		}
		g, e := exchange(a.grant, url.Values{"refresh_token": {a.Refresh}})
		if e != nil {
			if e != noNetwork {
				a.errorText = e.Error()
				p.resetCloud()
			}
			return nil, e
		}
		a.grant = g
	}
	q := url.Values{}
	route := "https://api.figma.com/v1/files/" + key
	if id != "" {
		route += "/nodes"
		q.Set("ids", id)
	}
	dep := 4
	if id == "" {
		q.Set("branch_data", "true")
	}
	if op == "branches" {
		dep = 1
	} else if op == "spec" {
		dep = 12
	} else if depth, ok := args["depth"].(float64); ok && depth >= 1 && depth <= 14 {
		dep = int(depth)
	}
	q.Set("depth", fmt.Sprint(dep))
	req, _ := http.NewRequest("GET", route+"?"+q.Encode(), nil)
	req.Header.Set("Authorization", "Bearer "+a.Access)
	p.mu.Lock()
	f := p.Files[key]
	if f == nil || f.Off {
		p.mu.Unlock()
		return nil, userStop
	}
	if op == "branches" && time.Now().Before(p.discoveryAfter) {
		p.mu.Unlock()
		return nil, errors.New("Figma 请求频率受限，请稍后再试")
	}
	epoch := f.epoch
	p.mu.Unlock()
	// Do not block the Mac UI, the plugin heartbeat or disconnect during I/O.
	access := a.Access
	a.Unlock()
	res, e := api.Do(req)
	var data M
	if e == nil {
		if res.StatusCode == 200 {
			e = json.NewDecoder(io.LimitReader(res.Body, 10<<20)).Decode(&data)
		}
		res.Body.Close()
	}
	a.Lock()
	if a.Access != access {
		return nil, userStop
	}
	if res == nil {
		return nil, noNetwork
	}
	if e != nil {
		return nil, errors.New("云端内容过大或格式异常，请指定更小的画板")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if f != p.Files[key] || f.Off || f.epoch != epoch {
		return nil, userStop
	}
	if res.StatusCode != 200 {
		f.cloudUntil = time.Time{}
		switch res.StatusCode {
		case 401:
			if a.errorText == "" {
				p.notice("请重新授权 Figma 账号")
			}
			a.errorText = "授权已失效"
			f.cloudProblem = "需授权"
			a.Expire = time.Now()
			p.cache = map[string]memoryRead{}
		case 403, 404:
			f.cloudProblem = "无访问权限"
			for k := range p.cache {
				if strings.HasPrefix(k, key+"/") {
					delete(p.cache, k)
				}
			}
		case 429:
			seconds, _ := strconv.Atoi(res.Header.Get("Retry-After"))
			if seconds < 1 {
				seconds = 60
			}
			if seconds > 86400 {
				seconds = 86400
			}
			p.discoveryAfter = time.Now().Add(time.Duration(seconds) * time.Second)
			return nil, errors.New("Figma 请求频率受限，请稍后再试")
		default:
			return nil, noNetwork
		}
		return nil, errors.New(f.cloudProblem + "，请核对链接和 Figma 权限")
	}
	node, _ := data["document"].(M)
	if id != "" {
		nodes, _ := data["nodes"].(M)
		sub, _ := nodes[id].(M)
		node, _ = sub["document"].(M)
	}
	if node == nil {
		return nil, errors.New("未找到指定画板")
	}
	f.cloudProblem = ""
	a.errorText = ""
	f.cloudUntil = time.Now().Add(2 * time.Minute)
	if id == "" {
		if err := p.discoverLocked(f, data); err != nil {
			return nil, err
		}
		if op == "branches" {
			return M{}, nil
		}
	} else if n := str(data, "name"); validTitle(n) && f.Parent == "" && !f.live() {
		f.Name = n
	}
	return cloudData(node, f.Name, op, args), nil
}
func cloudData(node M, name, op string, args M) M {
	limit := 120
	if x, ok := args["limit"].(float64); ok && x >= 1 && x <= 400 {
		limit = int(x)
	}
	if op == "spec" {
		limit = 1800
	}
	var rows, fonts, components []M
	colors := map[string]bool{}
	radii := map[float64]bool{}
	spacing := map[float64]bool{}
	var visit func(M, int)
	visit = func(n M, depth int) {
		if n == nil || len(rows) >= limit {
			return
		}
		r := M{"depth": depth}
		for _, k := range strings.Fields("id name type absoluteBoundingBox layoutMode itemSpacing paddingLeft paddingRight paddingTop paddingBottom cornerRadius componentId characters style") {
			if v, ok := n[k]; ok {
				r[k] = v
			}
		}
		if s, ok := n["style"].(M); ok && len(fonts) < 90 {
			fonts = append(fonts, M{"family": s["fontFamily"], "size": s["fontSize"], "style": s["fontStyle"], "weight": s["fontWeight"]})
		}
		if n["type"] == "COMPONENT" || n["type"] == "COMPONENT_SET" {
			components = append(components, M{"id": n["id"], "name": n["name"], "type": n["type"]})
		}
		for _, k := range strings.Fields("itemSpacing paddingLeft paddingRight paddingTop paddingBottom") {
			if v, ok := n[k].(float64); ok {
				spacing[v] = true
			}
		}
		if v, ok := n["cornerRadius"].(float64); ok {
			radii[v] = true
		}
		fills, _ := n["fills"].([]any)
		var c []string
		for _, raw := range fills {
			f, _ := raw.(M)
			if m, ok := f["color"].(M); ok && f["type"] == "SOLID" {
				ch := func(k string) int { v, _ := m[k].(float64); return int(v*255 + .5) }
				col := fmt.Sprintf("#%02X%02X%02X", ch("r"), ch("g"), ch("b"))
				colors[col] = true
				c = append(c, col)
			}
		}
		r["colors"] = c
		rows = append(rows, r)
		children, _ := n["children"].([]any)
		for _, child := range children {
			if len(rows) >= limit {
				break
			}
			m, _ := child.(M)
			visit(m, depth+1)
		}
	}
	visit(node, 0)
	if op == "read" {
		return M{"file": name, "source": "cloud", "nodes": rows, "limited": len(rows) == limit, "note": "编辑前须连接本地插件并重新读取版本"}
	}
	var cs []string
	for k := range colors {
		cs = append(cs, k)
	}
	sort.Strings(cs)
	numbers := func(set map[float64]bool) []float64 {
		var r []float64
		for v := range set {
			r = append(r, v)
		}
		sort.Float64s(r)
		return r
	}
	return M{"file": name, "scope": M{"id": node["id"], "name": node["name"]}, "source": "cloud", "sampled": len(rows), "colors": cs, "radii": numbers(radii), "spacing": numbers(spacing), "components": components, "fonts": fonts, "warnings": []string{"云端按指定范围取样，组件库和字体样式请用本地插件复核。"}}
}
