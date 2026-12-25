package main

import (
	"encoding/json"
	"os"
	"testing"
	"time"
)

const testPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP9KobjigAAAABJRU5ErkJggg=="

func wire(m M) M { b, _ := json.Marshal(m); var n M; json.Unmarshal(b, &n); return n }
func pack31(id string) M {
	return wire(M{"requestId": id, "frames": []M{{"name": "画板", "width": 200, "height": 300}}, "previews": []string{"data:image/png;base64," + testPng}, "hotspots": [][]M{{{"x": 0, "y": 0, "width": 1, "height": 1, "to": 0}}}})
}
func connect31(t *testing.T, p *personal) M {
	t.Helper()
	msg := M{"session": "design-test-31", "link": "https://figma.com/design/Main/branch/Child/运营活动", "file": "运营活动", "bind": true, "design31": true}
	x, c := p.plugin("/poll", msg)
	must(t, c == 200 && x["key"] == "Child")
	delete(msg, "bind")
	msg["key"] = "Child"
	return msg
}
func put31(t *testing.T, p *personal, id string) *designItem {
	t.Helper()
	pack := pack31(id)
	p.acceptDelivery(M{"delivery": M{"digest": designDigest(pack), "data": pack}})
	d := p.findDesign(id)
	if d == nil {
		t.Fatal("missing task")
	}
	return d
}
func TestDesignDurableDelivery(t *testing.T) {
	p := sample(t)
	h := newHub()
	v := pack31("design-01")
	v["session"] = "file:Child"
	v["id"] = "2:3"
	v["mode"] = "direct"
	_, e := h.execute("design", v)
	must(t, e != nil)
	must(t, save("desktop-trust.json", "test-fixture") == nil)
	_, e = h.execute("design", v)
	must(t, e == nil)
	scope, _ := designScope()
	must(t, len(outbox(scope)) == 1)
	st, e := os.Stat(path(outbox(scope)[0]))
	must(t, e == nil && st.Mode().Perm() == 0600)
	// No direct permission after the relay restarts or a legacy Mac checks in.
	h = newHub()
	r, _ := h.personalPoll(M{})
	must(t, r["delivery"] == nil)
	connect31(t, p)
	poll := func() M { r, _ := h.personalPoll(wire(p.syncPayload(M{"files": p.rows()}))); return wire(r) }
	first := poll()
	must(t, first["direct"] == nil)
	p.acceptDelivery(first)
	p.acceptDelivery(first)
	must(t, len(p.Designs) == 1 && p.Designs[0].Interactive && p.Designs[0].State == "pending")
	q, e := readBook(p.a)
	must(t, e == nil && len(q.Designs) == 1)
	p = q
	p.ack = M{"id": "design-01", "digest": "wrong"}
	again := poll()
	must(t, again["delivery"] != nil && len(outbox(scope)) == 1)
	p.acceptDelivery(again)
	p.acceptDelivery(poll())
	must(t, len(outbox(scope)) == 0 && len(p.Designs) == 1 && p.ack == nil)
	dup, e := h.execute("design", v)
	must(t, e == nil && dup["duplicate"] == true && dup["delivered"] == true)
	v["name"] = "新版"
	_, e = h.execute("design", v)
	must(t, e != nil)
	connect31(t, p)
	p.remote = true
	poll()
	v["requestId"] = "design-02"
	res, e := h.execute("design", v)
	must(t, e == nil && res["directEligible"] == true)
	must(t, poll()["direct"] == true && poll()["direct"] == nil)
}
func TestDesignValidation(t *testing.T) {
	for _, bad := range []M{{"id": "1:3"}, {"approved": true}, {"replaceIds": []string{"1:3"}}, {"requestId": "../escape"}, {"session": "https://figma.com/design/abc?node-id=1-2", "id": "3:4"}, {"mode": "direct"}, {"previews": []string{"https://external.invalid/payload"}}, {"hotspots": [][]M{{{"x": 0, "y": 0, "width": 1, "height": 1, "to": 2}}}}} {
		m := pack31("valid-id")
		for k, v := range bad {
			m[k] = v
		}
		if _, _, e := parseDesign(wire(m)); e == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}
func wait31(t *testing.T, p *personal) {
	t.Helper()
	for i := 0; i < 200; i++ {
		p.mu.Lock()
		done := p.designActive == ""
		p.mu.Unlock()
		if done {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("task did not settle")
}
func reply31(t *testing.T, p *personal, m M, op string, expected M, data M, err string) {
	t.Helper()
	for i := 0; i < 200; i++ {
		x, _ := p.plugin("/poll", m)
		if j, ok := x["job"].(M); ok {
			if j["op"] != op {
				t.Fatalf("got %s expected %s", j["op"], op)
			}
			for k, v := range expected {
				if j["args"].(M)[k] != v {
					t.Fatalf("unexpected argument %s", k)
				}
			}
			_, code := p.plugin("/result", M{"id": j["id"], "session": m["session"], "ok": err == "", "error": err, "data": wire(data)})
			must(t, code == 200)
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("job missing " + op)
}
func TestDesignImportAndRetry(t *testing.T) {
	p := sample(t)
	m := connect31(t, p)
	d := put31(t, p, "design-31")
	act := func(k string) error { return p.designAction("/design", M{"id": d.ID, "action": k, "confirmed": true}) }
	v, e := p.designData("/media", M{"id": d.ID, "kind": "preview", "index": float64(0)}, "")
	must(t, e == nil && v["src"] != nil)
	must(t, act("start") != nil)
	req := M{"id": d.ID, "key": "Child", "session": m["session"], "node": "1:2", "action": "start", "target": "Other"}
	_, c := p.plugin("/design", req)
	must(t, c == 403)
	req["target"] = "Child"
	_, c = p.plugin("/design", req)
	must(t, c == 200)
	reply31(t, p, m, "apply", M{"id": "1:2", "approved": nil, "design31": true}, nil, "分区空间不足")
	wait31(t, p)
	must(t, d.Fault == "space" && d.Target == "Child")
	must(t, p.designAction("/design", M{"id": d.ID, "action": "expand"}) != nil)
	must(t, act("expand") == nil)
	reply31(t, p, m, "apply", M{"expand": true}, nil, "超时，结果未知")
	wait31(t, p)
	must(t, d.Fault == "unknown" && act("start") != nil)
	must(t, act("check") == nil)
	result := M{"requestId": d.ID, "complete": true, "frames": []M{{"id": "5:6", "name": "结果"}}, "revisions": []string{"v1"}}
	reply31(t, p, m, "verify", M{"requestId": d.ID}, result, "")
	reply31(t, p, m, "screenshot", M{"id": "5:6"}, nil, "导出超时")
	wait31(t, p)
	must(t, d.State == "done" && d.Fault == "shot" && len(d.Results) == 1)
	must(t, act("shots") == nil)
	reply31(t, p, m, "screenshot", M{"id": "5:6"}, M{"data": testPng}, "")
	wait31(t, p)
	must(t, d.Shots == 1 && d.Fault == "")
	must(t, act("copy") == nil && len(p.Designs) == 2 && p.Designs[0].Target == "")
	must(t, act("star") == nil)
	clean := func() {
		must(t, p.designAction("/storage", M{"action": "clean", "confirmed": true, "preview": true, "source": true, "logs": true}) == nil)
	}
	clean()
	must(t, !d.SourceGone && !d.PreviewGone)
	must(t, act("star") == nil)
	clean()
	must(t, d.SourceGone && d.PreviewGone && !p.Designs[0].SourceGone)
	must(t, len(d.Results) == 1 && act("replace") != nil)
}
func TestDesignStopAndRecover(t *testing.T) {
	p := sample(t)
	connect31(t, p)
	d := put31(t, p, "design-40")
	must(t, p.designAction("/design", M{"id": d.ID, "action": "start", "target": "Child", "node": "1:2"}) == nil)
	must(t, p.designAction("/design", M{"id": d.ID, "action": "stop"}) == nil)
	wait31(t, p)
	must(t, d.Fault == "unknown")
	d.State = "running"
	must(t, p.save() == nil)
	q, e := readBook(p.a)
	must(t, e == nil && q.Designs[0].Fault == "unknown" && q.Designs[0].State == "error")
}

func TestReplaceNeverReplays(t *testing.T) {
	p := sample(t)
	m := connect31(t, p)
	d := put31(t, p, "design-50")
	d.State = "done"
	d.Target = "Child"
	d.Node = "1:2"
	d.Finished = time.Now().Unix()
	d.Revisions = []any{"base"}
	d.Results = []M{{"id": "9:9"}}
	act := func(a string, confirmed bool) error {
		return p.designAction("/design", M{"id": d.ID, "action": a, "confirmed": confirmed})
	}
	must(t, act("replace", false) != nil)
	must(t, act("replace", true) == nil)
	q, e := readBook(p.a)
	must(t, e == nil && q.Designs[0].Fault == "unknown")
	reply31(t, p, m, "apply", M{"approved": true, "replaceRequestId": d.ID}, nil, "写入结果未知")
	wait31(t, p)
	must(t, d.Fault == "unknown" && act("start", true) != nil)
	must(t, act("check", false) == nil)
	reply31(t, p, m, "verify", M{"approved": nil, "replaceRequestId": nil}, M{"complete": false, "frames": []M{}}, "")
	wait31(t, p)
	must(t, d.Request == d.ID && d.State == "done" && d.ReplaceRequest == "" && act("replace", false) != nil && act("start", true) != nil)
	must(t, act("replace", true) == nil)
	reply31(t, p, m, "apply", M{"approved": true, "replaceRequestId": d.ID}, nil, "字体不可用")
	wait31(t, p)
	must(t, d.State == "done" && d.Request == d.ID && d.ReplaceRequest == "")
}
