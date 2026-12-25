package main

import (
	"errors"
	"strings"
	"time"
)

// A single authenticated personal Mac owns the file registry and access checks.
// Public session rows describe files. The transport channel is never a file.
const macChannel = "personal-mac-v3"

func (h *hub) personalPoll(m M) (M, int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clean()
	s := h.sessions[macChannel]
	if s == nil {
		s = &session{role: "personal"}
		h.sessions[macChannel] = s
	}
	s.seen = time.Now()
	s.files = nil
	if rows, ok := m["files"].([]any); ok {
		for _, raw := range rows {
			f, _ := raw.(M)
			if validKey.MatchString(str(f, "key")) && len(s.files) < 500 {
				s.files = append(s.files, M{"session": "file:" + str(f, "key"), "file": str(f, "name"), "access": str(f, "access"), "page": str(f, "page")})
			}
		}
	}
	r := M{"mcpOnline": time.Since(h.mcp) < 16*time.Second}
	if j := s.active; j != nil && !j.sent && m["busy"] != true {
		j.sent = true
		r["job"] = M{"id": j.id, "op": j.op, "args": j.args}
	}
	h.deliverLocked(m, r)
	return r, 200
}
func (h *hub) personalRoute(op string, a M) (M, error, bool) {
	id := str(a, "session")
	if !strings.HasPrefix(id, "file:") && !strings.HasPrefix(id, "https://") {
		return nil, nil, false
	}
	if !strings.Contains("|read|spec|audit|screenshot|apply|edit|search|", "|"+op+"|") || strings.Contains(op, "|") || op == "" {
		return nil, errors.New("未知操作"), true
	}
	if _, _, e := parseLink(id); e != nil {
		return nil, e, true
	}
	delete(a, "reference")
	delete(a, "approved")
	d, e := h.call(macChannel, op, a)
	return d, e, true
}
