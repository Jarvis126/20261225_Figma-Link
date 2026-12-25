package main

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestBranchNamesAndSessions31(t *testing.T) {
	p := sample(t)
	add := func(links string) error { return p.action("/add", M{"links": links}) }
	must(t, add("https://figma.com/design/Main/SampleKit\nhttps://figma.com/design/Branch/SampleKit") == nil)
	must(t, p.action("/alias", M{"key": "Branch", "alias": "运营活动 · 春季"}) == nil)
	must(t, add("https://figma.com/design/Main/branch/Branch/SampleKit") == nil)
	f := p.Files["Branch"]
	must(t, f.Parent == "Main" && f.linkURL("2:8") == "https://www.figma.com/design/Main/branch/Branch?node-id=2-8")
	must(t, f.displayName() == "运营活动 · 春季")
	sid := "test-plugin31-session"
	initial := M{"session": sid, "file": "SampleKit", "bind": true, "link": f.linkURL(""), "selection": true}
	_, code := p.plugin("/poll", initial)
	must(t, code == 409 && !f.live())
	delete(initial, "selection")
	initial["file"] = "运营活动"
	initial["page"] = "主页面"
	initial["pageId"] = "2:3"
	initial["pages"] = []any{M{"id": "2:3", "name": "主页面"}}
	initial["design31"] = true
	r, code := p.plugin("/poll", initial)
	must(t, code == 200 && r["key"] == "Branch" && f.supportsDesign() && f.BranchName == "运营活动")
	row := r["file"].(M)
	must(t, row["name"] == "运营活动 · 春季" && row["parentName"] == "SampleKit" && row["originalName"] == "运营活动")
	must(t, p.action("/alias", M{"key": "Branch", "alias": ""}) == nil && f.displayName() == "运营活动")
	must(t, p.action("/alias", M{"key": "Branch", "alias": strings.Repeat("名", 73)}) != nil)
	_, code = p.plugin("/poll", M{"session": sid, "key": f.Key, "close": true})
	must(t, code == 200 && !f.Off && !f.live() && f.access() == "等待重连")
	_, code = p.plugin("/poll", M{"session": "another-test-session", "bind": true, "file": "运营活动", "link": f.linkURL("")})
	must(t, code == 200 && f.live() && !f.supportsDesign())
	must(t, p.action("/remove", M{"key": "Main"}) == nil && f.live() && p.Files[f.Key] == f)
	_, code = p.plugin("/leave", M{"session": "another-test-session", "key": f.Key})
	must(t, code == 200 && f.Off && !f.live())
	_, code = p.plugin("/poll", initial)
	must(t, code == 409)
	q, err := readBook(p.a)
	must(t, err == nil && q.Files["Branch"].Off && q.Files["Branch"].Parent == "Main")
}

func TestBranchDiscovery31(t *testing.T) {
	p := sample(t)
	must(t, p.action("/add", M{"links": "https://figma.com/design/Doc/SampleKit https://figma.com/design/Legacy/SampleKit"}) == nil)
	must(t, p.action("/alias", M{"key": "Legacy", "alias": "我的运营"}) == nil)
	old := api
	defer func() { api = old }()
	requests := 0
	code := 200
	api = &http.Client{Transport: cloudTransport(func(r *http.Request) (*http.Response, error) {
		requests++
		must(t, r.URL.Path == "/v1/files/Doc" && r.URL.Query().Get("branch_data") == "true" && r.URL.Query().Get("depth") == "1")
		body := `{"document":{"id":"0:0"},"name":"SampleKit","branches":[{"key":"Legacy","name":"运营活动"},{"key":"Child","name":"个人中心"},{"key":"UX","name":"体验诊断"},{"key":"Mobile","name":"移动端"},{"key":"Draft","name":"过程稿"},{"key":"Doc","name":"循环"},{"key":"bad/key","name":"无效"}]}`
		return &http.Response{StatusCode: code, Header: http.Header{"Retry-After": []string{"60"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	refresh := func() error { return p.action("/branches", M{"key": "Doc"}) }
	must(t, refresh() != nil && requests == 0)
	p.account.grant = grant{Access: "test-local-only", Expire: time.Now().Add(time.Hour)}
	must(t, refresh() == nil && len(p.Files) == 6)
	child, legacy := p.Files["Child"], p.Files["Legacy"]
	must(t, child.Discovered && child.Parent == "Doc" && child.displayName() == "个人中心" && !child.live())
	must(t, !legacy.Discovered && legacy.Parent == "Doc" && legacy.displayName() == "我的运营" && legacy.originalName() == "运营活动")
	must(t, p.action("/adopt", M{"key": "Child"}) == nil && !child.Discovered)
	must(t, p.action("/remove", M{"key": "UX"}) == nil && refresh() == nil && p.Files["UX"] == nil)
	code = 429
	must(t, refresh() != nil && refresh() != nil && requests == 3)
	must(t, p.action("/remove", M{"key": "Doc"}) == nil && len(p.Files) == 2)
	must(t, p.Files["Legacy"] != nil && p.Files["Child"] != nil)
}

func TestBranchLinkValidation31(t *testing.T) {
	p := sample(t)
	f, _, err := parseLink("https://figma.com/design/M/branch/B/2026%2F11%2F13-体验诊断")
	must(t, err == nil && f.Name == "2026/11/13 体验诊断")
	for _, url := range []string{"https://figma.com/design/M/branch/M/x", "https://figma.com/design/A/branch/B/x https://figma.com/design/B/branch/C/y", "https://figma.com/design/A/branch/B/x https://figma.com/design/C/branch/B/y"} {
		must(t, p.action("/add", M{"links": url}) != nil && len(p.Files) == 0)
	}
}

func TestJobCancel31(t *testing.T) {
	p := sample(t)
	sid := "running-local-job"
	poll := func(extra M) M {
		request := M{"session": sid, "file": "运营活动", "key": "Promo", "design31": true}
		for k, v := range extra {
			request[k] = v
		}
		r, status := p.plugin("/poll", request)
		must(t, status == 200)
		return r
	}
	poll(M{"bind": true, "link": "https://figma.com/design/Promo/运营活动"})
	stop := make(chan struct{})
	finished := make(chan error, 1)
	go func() { _, err := p.a.h.callUntil(sid, "targets", M{}, stop); finished <- err }()
	deadline := time.Now().Add(time.Second)
	id := ""
	for time.Now().Before(deadline) && id == "" {
		j, _ := poll(nil)["job"].(M)
		id = str(j, "id")
		if id == "" {
			time.Sleep(time.Millisecond)
		}
	}
	must(t, id != "")
	busy := M{"busy": true, "jobId": id}
	must(t, poll(busy)["cancelJob"] == nil)
	must(t, poll(M{"busy": true, "jobId": "older-job"})["cancelJob"] == "older-job")
	must(t, poll(busy)["cancelJob"] == nil)
	close(stop)
	must(t, <-finished == userStop)
	must(t, poll(busy)["cancelJob"] == id)
	must(t, poll(nil)["cancelJob"] == nil)
}
