package main

import (
	"errors"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const libraryName = "personal-v3.json"
const personalHost = "127.0.0.1:17453"

var validKey = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
var validNode = regexp.MustCompile("^[0-9]+:[0-9]+$")
var validRequest = regexp.MustCompile("^[a-zA-Z0-9_.-]{6,80}$")

type linked struct {
	Key, Name, Group          string
	Parent, Alias, BranchName string
	Discovered                bool
	pageID                    string
	design31                  bool
	pages, sections           []M
	nextDiscovery             time.Time
	Star, Off                 bool
	Updated                   int64
	session, page             string
	seen                      time.Time
	cloudUntil                time.Time
	cloudProblem              string
	epoch                     uint64
}
type record struct {
	At                                                   int64 `json:"at,omitempty"`
	ID, Name, Key, Ref, Node, Stage, Error, Time, Detail string
	Results                                              []string
	Done, Failed                                         bool
}
type book struct {
	designBook
	Ignored             map[string]bool `json:",omitempty"`
	Files               map[string]*linked
	Groups              []string
	Tasks               []*record
	Theme               string
	Notify, Boot, Ready bool
}
type memoryRead struct {
	data M
	when time.Time
}
type personal struct {
	designRuntime
	connectKey     string
	connectUntil   time.Time
	discoveryAfter time.Time
	mu             sync.Mutex
	book
	a             *console
	problem       string
	pluginWarning string
	awaiting      map[string]time.Time
	remote, mcp   bool
	seen          time.Time
	cache         map[string]memoryRead
	paused        map[string]string
	approval      chan string
	review        M
	active        *record
	stop          chan struct{}
	account       account
	alert         chan string
	show          chan string
}

func readBook(a *console) (*personal, error) {
	p := &personal{a: a, cache: map[string]memoryRead{}, paused: map[string]string{}, awaiting: map[string]time.Time{}, alert: make(chan string, 10), show: make(chan string, 8)}
	p.book = book{Files: map[string]*linked{}, Theme: "auto", Notify: true, Boot: true, Groups: []string{}, Tasks: []*record{}}
	if e := load(libraryName, &p.book); e != nil && !isNew(e) {
		return nil, e
	}
	if p.Files == nil {
		return nil, errors.New("文件列表损坏，已保留原数据")
	}
	for _, t := range p.Tasks {
		if !t.Done && !t.Failed {
			t.Stage = "执行中断"
			t.Failed = true
			t.Error = "请先核对画布，再继续操作。"
		}
	}
	p.initDesigns()
	return p, nil
}
func (p *personal) save() error { return save(libraryName, p.book) }
func parseLink(raw string) (*linked, string, error) {
	bad := errors.New("请粘贴完整的 Figma Design 文件或画板链接")
	if key, ok := strings.CutPrefix(raw, "file:"); ok && validKey.MatchString(key) {
		return &linked{Key: key}, "", nil
	}
	u, e := url.Parse(strings.TrimSpace(raw))
	if e != nil || u.Scheme != "https" || u.User != nil || (u.Host != "www.figma.com" && u.Host != "figma.com") {
		return nil, "", bad
	}
	path := u.RawPath
	if path == "" {
		path = u.EscapedPath()
	}
	bits := strings.Split(strings.Trim(path, "/"), "/")
	if len(bits) < 2 || (bits[0] != "design" && bits[0] != "file") || !validKey.MatchString(bits[1]) {
		return nil, "", bad
	}
	key, parent := bits[1], ""
	bits = bits[2:]
	if len(bits) >= 2 && bits[0] == "branch" {
		parent, key = key, bits[1]
		bits = bits[2:]
	}
	if key == parent || len(bits) > 1 || !validKey.MatchString(key) {
		return nil, "", bad
	}
	name := "Figma · " + key
	if len(bits) > 0 {
		n, err := url.PathUnescape(bits[0])
		if err != nil || !validTitle(n) {
			return nil, "", bad
		}
		name = strings.ReplaceAll(n, "-", " ")
	}
	id := strings.ReplaceAll(u.Query().Get("node-id"), "-", ":")
	if id != "" && !validNode.MatchString(id) {
		return nil, "", errors.New("画板编号无效，请复制画板链接")
	}
	return &linked{Key: key, Name: name, Parent: parent, Updated: time.Now().Unix()}, id, nil
}
func designURL(k, n string) string {
	if !validKey.MatchString(k) {
		return ""
	}
	u := "https://www.figma.com/design/" + k
	if n != "" {
		if !validNode.MatchString(n) {
			return ""
		}
		u += "?node-id=" + strings.ReplaceAll(n, ":", "-")
	}
	return u
}
func (p *personal) add(f *linked) (*linked, error) {
	if err := p.checkParent(f); err != nil {
		return nil, err
	}
	if old := p.Files[f.Key]; old != nil {
		if old.Off || (!old.Discovered && (f.Parent == "" || old.Parent != "")) {
			return old, nil
		}
		previous := *old
		old.Discovered = false
		if f.Parent != "" {
			old.Parent = f.Parent
		}
		if err := p.save(); err != nil {
			*old = previous
			return nil, err
		}
		return old, nil
	}
	if f.Name == "" {
		return nil, errors.New("该文件未关联，请提供完整链接")
	}
	if len(p.Files) >= 500 {
		return nil, errors.New("关联文件数量已达 500")
	}
	p.Files[f.Key] = f
	ignored := p.Ignored[f.Key]
	delete(p.Ignored, f.Key)
	if e := p.save(); e != nil {
		delete(p.Files, f.Key)
		if ignored {
			p.Ignored[f.Key] = true
		}
		return nil, e
	}
	return f, nil
}
func (f *linked) live() bool {
	return f != nil && !f.Off && f.session != "" && time.Since(f.seen) < 10*time.Second
}
func (f *linked) supportsDesign() bool { return f.live() && f.design31 }
func (f *linked) access() string {
	switch {
	case f.Off:
		return "已断开"
	case f.live():
		return "本地已连接"
	case time.Now().Before(f.cloudUntil):
		return "云端可读"
	case f.cloudProblem != "":
		return f.cloudProblem
	case f.session != "":
		return "等待重连"
	default:
		return "待连接"
	}
}
func (p *personal) rows() []M {
	out := []M{}
	for _, f := range p.Files {
		out = append(out, p.fileRow(f))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i]["updated"] == out[j]["updated"] {
			return str(out[i], "name") < str(out[j], "name")
		}
		return out[i]["updated"].(int64) > out[j]["updated"].(int64)
	})
	return out
}
func (p *personal) notice(s string) {
	if p.Notify {
		select {
		case p.alert <- s:
		default:
		}
	}
}
func (p *personal) open(page string) {
	select {
	case p.show <- page:
	default:
	}
}
func (p *personal) clearFile(f *linked, remove bool) {
	p.pauseDesignsLocked(f.Key)
	f.Off = true
	f.epoch++
	f.cloudUntil = time.Time{}
	f.cloudProblem = ""
	if f.session != "" {
		p.paused[f.session] = f.Key
		p.a.h.plugin("/leave", M{"session": f.session})
	}
	f.session = ""
	f.page = ""
	f.pageID, f.pages, f.sections = "", nil, nil
	if p.connectKey == f.Key {
		p.connectKey = ""
	}
	for id := range p.cache {
		if strings.HasPrefix(id, f.Key+"/") {
			delete(p.cache, id)
		}
	}
	if t := p.active; t != nil && (t.Key == f.Key || t.Ref == f.Key) {
		p.cancel()
	}
	if remove {
		if f.Parent != "" {
			if p.Ignored == nil {
				p.Ignored = map[string]bool{}
			}
			p.Ignored[f.Key] = true
		} else {
			for k, child := range p.Files {
				if child.Parent == f.Key && child.Discovered {
					delete(p.Files, k)
				}
			}
		}
		delete(p.Files, f.Key)
	}
}
func (p *personal) cancel() {
	if p.stop != nil {
		select {
		case <-p.stop:
		default:
			close(p.stop)
		}
	}
}
func (p *personal) plugin(route string, m M) (M, int) {
	if route == "/design" || route == "/targets" || route == "/media" {
		return p.pluginDesign(route, m)
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	sid := str(m, "session")
	if !validKey.MatchString(sid) || len(sid) < 10 || sid == macChannel {
		return M{}, 400
	}
	if route == "/result" {
		return p.a.h.plugin(route, m)
	}
	if route != "/poll" && route != "/leave" {
		return M{}, 404
	}
	key := str(m, "key")
	if m["manage"] == true {
		p.open("files")
	}
	for k, entry := range p.Files {
		if entry.session == sid && k != key {
			// A lost response can leave the original plugin unaware that its
			// confirmed bind succeeded. Only resume that same live session.
			if key == "" && entry.live() && str(m, "file") == entry.Name && route == "/poll" {
				key = k
				continue
			}
			return M{"error": "请先断开原文件再重新关联"}, 409
		}
	}
	if m["close"] == true && route == "/poll" {
		if f := p.Files[key]; f != nil && f.session == sid {
			p.a.h.plugin("/leave", M{"session": sid})
			p.pauseDesignsLocked(key)
			f.seen = time.Time{}
			p.paused[sid] = key
		}
		return M{"closed": true}, 200
	}
	if m["bind"] == true {
		f, _, e := parseLink(str(m, "link"))
		if e != nil {
			return M{"error": e.Error()}, 400
		}
		if m["design31"] == true && f.Name == "" {
			return M{"error": "请粘贴完整的 Figma 文件链接"}, 400
		}
		if key != "" && key != f.Key {
			return M{"error": "请先断开原文件再重新关联"}, 409
		}
		if old := p.Files[f.Key]; old != nil && old.Off {
			return M{"error": "此文件已手动断开，请在管理中心点击重新连接"}, 409
		}
		if old := p.Files[f.Key]; old != nil && old.live() && old.session != sid {
			return M{"error": "该文件已在另一个插件中连接，请确认文件链接"}, 409
		}
		if m["design31"] == true {
			name := str(m, "file")
			if !validTitle(name) {
				return M{"error": "请重新读取当前文件名称"}, 400
			}
			if old := p.Files[f.Key]; old != nil && old.originalName() != name {
				// A renamed or previously unidentified document may be bound
				// explicitly by URL. Never match another known file by default.
				if m["selection"] == true {
					return M{"error": "当前文件名不符，请粘贴当前文件链接核对"}, 409
				}
				for _, other := range p.Files {
					if other.originalName() == name && other.Key != f.Key && old.BranchName != "" {
						return M{"error": "链接与当前分支名称不符，请重新核对"}, 409
					}
				}
			}
		}
		if m["selection"] == true {
			if p.Files[f.Key] == nil || p.ambiguous(str(m, "file"), f.Key) {
				return M{"error": "文件名称重复或列表有变，请粘贴当前链接确认"}, 409
			}
		}
		if _, e = p.add(f); e != nil {
			return M{"error": e.Error()}, 400
		}
		key = f.Key
		delete(p.paused, sid)
	}
	f := p.Files[key]
	if route == "/leave" {
		if f != nil && f.session == sid {
			p.clearFile(f, false)
			if p.save() != nil {
				return M{"error": "未能保存设置"}, 500
			}
		}
		return M{"off": true}, 200
	}
	if p.paused[sid] != "" || key != "" && (f == nil || f.Off) {
		return M{"off": true}, 200
	}
	if key == "" {
		if name := str(m, "file"); name != "" && len(name) < 500 {
			for n, at := range p.awaiting {
				if time.Since(at) > 8*time.Second {
					delete(p.awaiting, n)
				}
			}
			if len(p.awaiting) < 32 {
				p.awaiting[name] = time.Now()
			}
		}
		out := M{"bind": true, "files": p.rows()}
		if time.Now().Before(p.connectUntil) {
			out["suggested"] = p.connectKey
		}
		return out, 200
	}
	if f.live() && f.session != sid {
		return M{"error": "该文件已在另一个插件中连接，请确认文件链接"}, 409
	}
	if f.session == "" && m["bind"] != true && m["design31"] == true {
		return M{"bind": true, "files": p.rows()}, 200
	}
	if m["bind"] != true && f.session != sid && f.session != "" {
		return M{"off": true}, 200
	}
	if f.session != sid && f.session != "" {
		p.a.h.plugin("/leave", M{"session": f.session})
		p.paused[f.session] = key
	}
	if name := str(m, "file"); validTitle(name) && (f.Name != name || (f.Parent != "" && f.BranchName != name)) {
		f.Name = name
		if f.Parent != "" {
			f.BranchName = name
		}
		if p.save() != nil {
			return M{"error": "无法保存文件名，请检查磁盘空间"}, 500
		}
	}
	if p.connectKey == key {
		p.connectKey = ""
	}
	if id := str(m, "pageId"); validNode.MatchString(id) {
		f.pageID = id
		if m["pages"] != nil {
			f.pages = pageNames(m["pages"])
		}
		if m["sections"] != nil {
			f.sections = pageNames(m["sections"])
		}
	}
	if len(str(m, "page")) > 1200 {
		return M{"error": "页面名称过长"}, 400
	}
	delete(p.awaiting, f.Name)
	f.session = sid
	f.design31 = m["design31"] == true
	f.page = str(m, "page")
	f.seen = time.Now()
	busy := m["busy"] == true
	if p.active != nil {
		select {
		case <-p.stop:
			busy = true
		default:
		}
		if !p.remote || time.Since(p.seen) > 10*time.Second {
			busy = true
		}
	}
	result, code := p.a.h.plugin("/poll", M{"session": sid, "role": "design", "file": hubLabel(f.displayName()), "page": hubLabel(f.page), "busy": busy})
	if code != 200 {
		f.seen = time.Time{}
		return M{"error": "连接数量超出限制，请关闭不用的插件"}, code
	}
	response := M{"key": key, "job": result["job"], "remote": p.remote, "mcp": p.mcp, "file": p.fileRow(f)}
	// A stop or timeout removes the job from the relay. The browser may
	// still be awaiting an asynchronous Figma operation on that same page.
	if id := str(m, "jobId"); m["busy"] == true && id != "" && len(id) <= 128 {
		h := p.a.h
		h.mu.Lock()
		s := h.sessions[sid]
		running := s != nil && s.active != nil && s.active.sent && s.active.id == id
		h.mu.Unlock()
		if !running {
			response["cancelJob"] = id
		}
	}
	if f.design31 {
		response["designs"] = p.pluginDesignsLocked(key)
	}
	return response, code
}
func (p *personal) syncLoop() {
	a := p.a
	var pending M
	finished := make(chan M, 1)
	busy := false
	for {
		select {
		case pending = <-finished:
		default:
		}
		p.mu.Lock()
		files := p.rows()
		for i, f := range files {
			files[i] = M{"key": f["key"], "name": f["name"], "page": f["page"], "access": f["access"]}
		}
		p.mu.Unlock()
		if pending != nil {
			_, code := a.g.remote.send(a.g.client, "/v3/result", pending)
			if code == 200 || code == 409 || code == 400 {
				pending = nil
				busy = false
			}
		}
		r, code := a.g.remote.send(a.g.client, "/v3/sync", p.syncPayload(M{"files": files, "busy": busy}))
		if code == 200 {
			p.acceptDelivery(r)
		}
		p.mu.Lock()
		p.remote = code == 200
		p.mcp = r["mcpOnline"] == true
		p.problem = ""
		if p.remote {
			p.seen = time.Now()
		} else if code == 401 || code == 403 {
			p.problem = "开发机未认可这台 Mac，请核对设备授权"
		} else if code == 404 {
			p.problem = "开发机连接服务需要升级到 3.1.0"
		} else {
			p.problem = "暂时无法连接开发机，请检查办公网络。正在自动重试。"
		}
		p.mu.Unlock()
		if j, ok := r["job"].(M); ok && !busy && code == 200 {
			busy = true
			go func() {
				d, e := p.run(j)
				v := M{"id": j["id"], "ok": e == nil}
				if e != nil {
					v["error"] = e.Error()
				} else {
					v["data"] = d
				}
				finished <- v
			}()
		}
		delay := 1250 * time.Millisecond
		if code != 200 {
			delay = 3 * time.Second
		}
		select {
		case <-a.exit:
			return
		case <-a.refresh:
		case pending = <-finished:
		case <-time.After(delay):
		}
	}
}
