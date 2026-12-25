package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

type M = map[string]any

func str(m M, k string) string { v, _ := m[k].(string); return v }

type job struct {
	id     string
	op     string
	args   M
	sent   bool
	result chan M
}
type session struct {
	role, file, page string
	files            []M
	seen             time.Time
	selection        any
	active           *job
	done             string
}
type snapshot struct {
	data  M
	until time.Time
}
type hub struct {
	designRelay
	exit     chan struct{}
	shutdown sync.Once
	mu       sync.Mutex
	sessions map[string]*session
	mcp      time.Time
	specs    map[string]snapshot
}

func newHub() *hub {
	return &hub{exit: make(chan struct{}), sessions: map[string]*session{}, specs: map[string]snapshot{}}
}

const ttl = 35 * time.Second

func (h *hub) clean() {
	for k, s := range h.sessions {
		if time.Since(s.seen) > ttl {
			h.drop(k)
		}
	}
	for k, f := range h.specs {
		if time.Now().After(f.until) {
			delete(h.specs, k)
		}
	}
}
func (h *hub) drop(k string) {
	if s := h.sessions[k]; s != nil && s.active != nil {
		s.active.result <- M{"ok": false, "error": "文件插件已断开。写入可能已完成，请先核对原请求编号。"}
	}
	delete(h.sessions, k)
}
func (h *hub) stateLocked() M {
	rows := []M{}
	online := false
	for id, s := range h.sessions {
		if id == macChannel {
			if time.Since(s.seen) < 12*time.Second {
				rows = append(rows, s.files...)
				online = true
			}
			continue
		}

		rows = append(rows, M{"session": id, "file": s.file, "role": s.role, "page": s.page, "selection": s.selection, "ageSeconds": int(time.Since(s.seen).Seconds()), "busy": s.active != nil})
	}
	var waiting int
	if scope, e := designScope(); e == nil {
		waiting = len(outbox(scope))
	}
	var designs []M
	if online {
		designs = h.onlineDesigns
	}
	var busy bool
	if mac := h.sessions[macChannel]; mac != nil {
		busy = mac.active != nil
	}
	return M{"designWaiting": waiting, "designs": designs, "designReady": online && h.channel != "", "busy": busy, "personalMac": online, "sessions": rows, "mcpOnline": time.Since(h.mcp) < 16*time.Second, "job": nil}
}
func (h *hub) plugin(path string, m M) (M, int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clean()
	if path == "/state" {
		return h.stateLocked(), 200
	}
	id := str(m, "session")
	if len(id) < 8 || len(id) > 100 {
		return M{"error": "session"}, 400
	}
	if id == macChannel && path != "/v3/result" {
		return M{}, 403
	}
	s := h.sessions[id]
	switch path {
	case "/leave":
		h.drop(id)
		return M{"ok": true}, 200
	case "/poll":
		role := str(m, "role")
		if (role != "design" && role != "reference") || len(str(m, "file")) > 500 || len(str(m, "page")) > 500 {
			return M{}, 400
		}
		if s == nil {
			if len(h.sessions) >= 24 {
				return M{}, 429
			}
			s = &session{role: role}
			h.sessions[id] = s
		}
		if role != s.role {
			return M{}, 409
		}
		s.file = str(m, "file")
		s.page = str(m, "page")
		s.selection = m["selection"]
		s.seen = time.Now()
		r := h.stateLocked()
		if j := s.active; j != nil && !j.sent && m["busy"] != true {
			j.sent = true
			r["job"] = M{"id": j.id, "op": j.op, "args": j.args}
		}
		return r, 200
	case "/result", "/v3/result":
		if s == nil {
			return M{}, 409
		}
		jid := str(m, "id")
		if jid != "" && s.done == jid {
			return M{"ok": true}, 200
		}
		j := s.active
		if j == nil || !j.sent || j.id != jid {
			return M{}, 409
		}
		s.done = jid
		s.active = nil
		s.seen = time.Now()
		j.result <- m
		return M{"ok": true}, 200
	}
	return M{}, 404
}

func (h *hub) call(id, op string, a M) (M, error) { return h.callUntil(id, op, a, nil) }
func (h *hub) callUntil(id, op string, a M, stop <-chan struct{}) (M, error) {
	h.mu.Lock()
	h.clean()
	s := h.sessions[id]
	if s == nil {
		h.mu.Unlock()
		if id == macChannel {
			return nil, errors.New("个人版 Mac 尚未连接，请打开 Figma Link 3 检查连接管理")
		}
		return nil, errors.New("文件当前离线。请先在文件里运行 Figma Link，使用 figma_status 确认会话。")
	}
	if id == macChannel && time.Since(s.seen) > 12*time.Second {
		h.mu.Unlock()
		return nil, errors.New("Mac 助手暂时离线，等待恢复后再试")
	}
	if op == "apply" && s.role != "design" && s.role != "personal" {
		h.mu.Unlock()
		return nil, errors.New("规范稿仅可读取。请在目标设计稿中选择允许新增画板。")
	}
	if s.active != nil {
		h.mu.Unlock()
		return nil, errors.New("该文件仍在处理上次操作，请稍后重试")
	}
	j := &job{id: random(16), op: op, args: a, result: make(chan M, 1)}
	s.active = j
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		if s.active == j {
			s.active = nil
		}
		h.mu.Unlock()
	}()
	select {
	case <-stop:
		return nil, userStop
	case r := <-j.result:
		if r["ok"] != true {
			return nil, fmt.Errorf("%s", str(r, "error"))
		}
		d, ok := r["data"].(M)
		if !ok {
			return nil, errors.New("文件返回格式异常")
		}
		return d, nil
	case <-time.After(78 * time.Second):
		return nil, errors.New("等待画布超时，结果未知。先读回确认，使用同一 requestId 重试，勿重复生成。")
	}
}

// Build a reference query before creating an instance, even if only the component name was supplied.
func inferQueries(a M) []string {
	var out []string
	terms, _ := a["queries"].([]any)
	add := func(q string) {
		if q != "" && len(out) < 12 {
			out = append(out, q)
		}
	}
	for _, v := range terms {
		if q, ok := v.(string); ok {
			add(q)
		}
	}
	var visit func(any, int)
	visit = func(x any, depth int) {
		if depth > 16 || len(out) >= 12 {
			return
		}
		if rows, ok := x.([]any); ok {
			for _, r := range rows {
				if n, ok := r.(M); ok {
					q := str(n, "componentName")
					if q != "" {
						parts := strings.Split(q, "/")
						add(q)
						if len(parts) > 1 {
							add(parts[0])
							add(parts[len(parts)-1])
						}
					}
					visit(n["children"], depth+1)
				}
			}
		}
	}
	visit(a["frames"], 0)
	return out
}
func (h *hub) execute(op string, a M) (M, error) {
	if op == "status" {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.clean()
		m := h.stateLocked()
		keys := []M{}
		for id, s := range h.specs {
			keys = append(keys, M{"snapshot": id, "expires": s.until, "file": s.data["file"], "scope": s.data["scope"]})
		}
		m["snapshots"] = keys
		return m, nil
	}
	if op == "design" {
		return h.enqueueDesign(a)
	}
	if d, e, ok := h.personalRoute(op, a); ok {
		return d, e
	}
	if str(a, "session") == macChannel {
		return nil, errors.New("请使用文件链接")
	}
	if !strings.Contains("|read|spec|search|apply|audit|screenshot|", "|"+op+"|") || strings.Contains(op, "|") {
		return nil, errors.New("不支持的操作")
	}
	sid := str(a, "session")
	if op == "audit" || op == "apply" {
		h.mu.Lock()
		h.clean()
		ref := str(a, "referenceSession")
		cached := str(a, "snapshot")
		var refs []string
		for k, r := range h.sessions {
			if r.role == "reference" && sid != k {
				refs = append(refs, k)
			}
		}
		s := h.sessions[sid]
		isDesign := s != nil && s.role == "design"
		snap, has := h.specs[cached]
		h.mu.Unlock()
		if op == "apply" && !isDesign {
			return nil, errors.New("请在目标文件开启本次新增画板权限，并核对会话 ID")
		}
		if cached != "" && ref != "" {
			return nil, errors.New("请选择实时规范或快照中的一种")
		}
		delete(a, "reference")
		if cached != "" {
			if !has {
				return nil, errors.New("规范快照已失效，请重新获取")
			}
			a["reference"] = snap.data
		} else {
			if ref == "" && len(refs) > 1 {
				return nil, errors.New("连接了多个规范文件，请指定 referenceSession")
			}
			if ref == "" && len(refs) == 1 {
				ref = refs[0]
			}
			if ref != "" {
				ok := false
				for _, v := range refs {
					if v == ref {
						ok = true
					}
				}
				if !ok {
					return nil, errors.New("规范文件未作为只读来源连接")
				}
				d, e := h.call(ref, "spec", M{"id": a["referenceId"], "queries": inferQueries(a)})
				if e != nil {
					return nil, e
				}
				a["reference"] = d
			} else if op == "apply" && a["allowNoReference"] != true || str(a, "referenceId") != "" {
				return nil, errors.New("请先连接只读规范稿或指定规范快照。若已明确无需外部规范，可以设置 allowNoReference。")
			}
		}
	}
	d, e := h.call(sid, op, a)
	if e != nil {
		return nil, e
	}
	if op == "spec" && a["save"] == true {
		h.mu.Lock()
		defer h.mu.Unlock()
		h.clean()
		if len(h.specs) >= 10 {
			return nil, errors.New("规范快照已达上限，最长保留 30 分钟")
		}
		key := random(12)
		d["snapshot"] = key
		h.specs[key] = snapshot{d, time.Now().Add(30 * time.Minute)}
	}
	return d, nil
}
func (h *hub) control(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		http.NotFound(w, r)
		return
	}
	if r.URL.Path == "/shutdown" {
		reply(w, 200, M{"ok": true})
		h.shutdown.Do(func() { close(h.exit) })
		return
	}
	if r.URL.Path == "/beat" {
		h.mu.Lock()
		h.mcp = time.Now()
		h.clean()
		h.mu.Unlock()
		reply(w, 200, M{"ok": true})
		return
	}
	if r.URL.Path != "/call" {
		http.NotFound(w, r)
		return
	}
	var req struct {
		Op   string
		Args M
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBytes)).Decode(&req) != nil || req.Args == nil {
		reply(w, 400, M{})
		return
	}
	d, err := h.execute(req.Op, req.Args)
	if err != nil {
		reply(w, 200, M{"error": err.Error()})
		return
	}
	reply(w, 200, M{"data": d})
}
