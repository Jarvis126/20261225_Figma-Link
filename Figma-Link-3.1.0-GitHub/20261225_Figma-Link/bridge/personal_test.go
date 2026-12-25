package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func sample(t *testing.T) *personal {
	t.Helper()
	dir = t.TempDir()
	a := &console{h: newHub(), exit: make(chan struct{}), refresh: make(chan struct{}, 1), key: random(24), origin: "http://127.0.0.1:2233"}
	p, e := readBook(a)
	must(t, e == nil)
	return p
}
func TestPersonalScopeAndDisconnect(t *testing.T) {
	p := sample(t)
	link := "https://www.figma.com/design/Sample/branch/Child/First?node-id=3-8"
	for _, bad := range []string{"http://www.figma.com/design/Doc1", "https://www.figma.com.bad/design/Sample", "https://u@figma.com/design/Key", "https://figma.com/design/Key/home?node-id=wrong", "https://figma.com/design/a%2F..%2Fb/page", "https://www.figma.com/proto/abc"} {
		_, _, e := parseLink(bad)
		must(t, e != nil)
	}
	_, _, e := p.choose(link, "1:5")
	must(t, e != nil && len(p.Files) == 0)
	k, n, e := p.choose(link, "")
	must(t, e == nil && k == "Child" && n == "3:8")
	msg := M{"session": "test-doc-1234", "bind": true, "link": link, "file": "My document"}
	x, status := p.plugin("/poll", msg)
	must(t, status == 200 && x["key"] == k)
	f := p.Files[k]
	must(t, f.live())
	f.seen = time.Now().Add(-time.Minute)
	must(t, !f.live() && f.access() == "等待重连")
	x, status = p.plugin("/poll", M{"session": "test-doc-1234", "key": k})
	must(t, status == 200 && f.live())
	p.cache[k+"/tmp"] = memoryRead{M{}, time.Now()}
	p.clearFile(f, false)
	must(t, len(p.cache) == 0)
	x, status = p.plugin("/poll", M{"session": "test-doc-1234", "key": k})
	must(t, status == 200 && x["off"] == true)
	_, _, e = p.choose(link, "")
	must(t, e != nil)
	must(t, p.save() == nil)
	q, e := readBook(p.a)
	must(t, e == nil && q.Files[k].Off)
}
func TestPersonalConsoleBoundary(t *testing.T) {
	p := sample(t)
	x, c := p.a.h.plugin("/poll", M{"session": macChannel, "role": "design"})
	must(t, c == 403 && x["job"] == nil)
	_, e := p.a.h.execute("read", M{"session": "https://figma.com/design/abc"})
	must(t, e != nil)
}

type cloudTransport func(r *http.Request) (*http.Response, error)

func (f cloudTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestPersonalCloud(t *testing.T) {
	p := sample(t)
	old := api
	defer func() { api = old }()
	mode := 200
	api = &http.Client{Transport: cloudTransport(func(r *http.Request) (*http.Response, error) {
		must(t, r.URL.Host == "api.figma.com" && r.URL.Scheme == "https")
		var response string
		if r.URL.Path == "/v1/oauth/refresh" {
			id, sec, ok := r.BasicAuth()
			must(t, ok && id == "test" && sec == "dummy")
			response = `{"access_token":"renewed","expires_in":3600}`
		} else {
			must(t, r.Header.Get("Authorization") == "Bearer renewed" && r.URL.Path == "/v1/files/Doc/nodes" && (r.URL.Query().Get("ids") == "3:8" || mode == 0 && r.URL.Query().Get("ids") == "4:8"))
			if mode == 0 {
				return nil, fmt.Errorf("offline")
			}
			response = `{"name":"Live","nodes":{"3:8":{"document":{"id":"3:8","name":"Header","type":"FRAME","cornerRadius":8,"fills":[{"type":"SOLID","color":{"r":1,"g":0,"b":0}}]}}}}`
		}
		return &http.Response{StatusCode: mode, Body: io.NopCloser(strings.NewReader(response))}, nil
	})}
	p.account.grant = grant{Client: "test", Secret: "dummy", Refresh: "testing", Access: "expired", Expire: time.Now().Add(-time.Hour)}
	k, id, e := p.choose("https://figma.com/design/Doc/Header?node-id=3-8", "")
	must(t, e == nil)
	a := M{"id": id}
	d, e := p.access(k, "spec", a, true)
	must(t, e == nil && d["colors"].([]string)[0] == "#FF0000")
	must(t, p.Files[k].access() == "云端可读" && !p.Files[k].live())
	mode = 0
	d, e = p.access(k, "spec", a, true)
	must(t, e == nil && d["cacheOnly"] == true)
	_, e = p.access(k, "spec", a, false)
	must(t, e != nil)
	_, e = p.access(k, "spec", M{"id": "4:8"}, true)
	must(t, e != nil)
	mode = 403
	_, e = p.access(k, "spec", a, true)
	must(t, e != nil && len(p.cache) == 0 && !p.Files[k].live())
	data, _ := json.Marshal(p.state())
	must(t, !strings.Contains(string(data), "renewed"))
	bookBytes, _ := os.ReadFile(path(libraryName))
	must(t, !strings.Contains(string(bookBytes), "renewed"))
}
func TestPersonalAbort(t *testing.T) {
	p := sample(t)
	h := p.a.h
	poll := M{"session": "registered-file", "role": "design"}
	h.plugin("/poll", poll)
	stop := make(chan struct{})
	done := make(chan error, 1)
	go func() { _, e := h.callUntil("registered-file", "edit", M{}, stop); done <- e }()
	close(stop)
	select {
	case e := <-done:
		must(t, e == userStop)
	case <-time.After(time.Second):
		t.Fatal("did not stop")
	}
	d, c := h.plugin("/poll", poll)
	must(t, c == 200 && d["job"] == nil)
}
