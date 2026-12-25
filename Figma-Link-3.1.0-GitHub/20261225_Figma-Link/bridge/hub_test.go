package main

import (
	"crypto/tls"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func must(t *testing.T, ok bool) {
	t.Helper()
	if !ok {
		t.Fatal("unexpected outcome")
	}
}
func TestSignedGateway(t *testing.T) {
	dir = t.TempDir()
	h := newHub()
	cert, e := issue()
	must(t, e == nil)
	srv := httptest.NewUnstartedServer(&gateway{h: h, lan: true})
	srv.TLS = &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13}
	srv.StartTLS()
	defer srv.Close()
	p := target{strings.TrimPrefix(srv.URL, "https://"), digest(cert.Certificate[0]), random(24)}
	must(t, save("ticket.json", ticket{digest([]byte(p.Token)), time.Now().Add(time.Minute)}) == nil)
	wrong := p
	wrong.Pin = digest([]byte("bad"))
	_, code := wrong.send(wrong.client(), "/pair", M{})
	must(t, code == 503)
	m, code := p.send(p.client(), "/pair", M{})
	must(t, code == 200)
	_, code = p.send(p.client(), "/pair", M{})
	must(t, code == 401)
	_, code = p.send(p.client(), "/state", M{})
	must(t, code == 401)
	p.Token = str(m, "token")
	_, code = p.send(p.client(), "/poll", M{"session": "00000000", "role": "reference"})
	must(t, code == 200)
	_, code = p.send(p.client(), "/call", M{})
	must(t, code == 404)
	os.Remove(path("peer.json"))
	_, code = p.send(p.client(), "/state", M{})
	must(t, code == 401)
	must(t, save("ticket.json", ticket{digest([]byte(p.Token)), time.Now().Add(-time.Second)}) == nil)
	_, code = p.send(p.client(), "/pair", M{})
	must(t, code == 401)
}
func TestBrowser(t *testing.T) {
	h := newHub()
	g := &gateway{h: h, token: random(18)}
	for _, test := range []struct {
		origin, key, host string
		code              int
	}{{"null", g.token, local, 200}, {"null", g.token, "localhost:17452", 200}, {"null", "bad", "localhost:17452", 401}, {"null", g.token, "localhost:17453", 403}, {"null", g.token, "localhost.example.com:17452", 403}, {"https://example.com", g.token, "localhost:17452", 403}, {"null", "wrong", local, 401}, {"https://example.com", g.token, local, 403}, {"null", g.token, "attacker.test", 403}} {
		r := httptest.NewRequest("POST", "/state", strings.NewReader("{}"))
		r.Host = test.host
		r.Header.Set("Origin", test.origin)
		r.Header.Set("Authorization", "Bearer "+test.key)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		must(t, w.Code == test.code)
	}
}
func TestFileRoles(t *testing.T) {
	h := newHub()
	doc := M{"session": "demo-design", "role": "design"}
	ref := M{"session": "demo-source", "role": "reference"}
	h.plugin("/poll", doc)
	h.plugin("/poll", ref)
	_, e := h.execute("apply", ref)
	must(t, e != nil)
	_, code := h.plugin("/poll", M{"session": "demo-source", "role": "design"})
	must(t, code == 409)
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		d, e := h.execute("apply", M{"session": "demo-design"})
		if e != nil || d["result"] != "drawn" {
			t.Error(e)
		}
	}()
	for ix, m := range []M{ref, doc} {
		var j M
		for i := 0; i < 100; i++ {
			v, _ := h.plugin("/poll", m)
			if v["job"] != nil {
				j = v["job"].(M)
				break
			}
			time.Sleep(time.Millisecond * 5)
		}
		must(t, j["op"] == []string{"spec", "apply"}[ix])
		if ix == 1 {
			must(t, j["args"].(M)["reference"].(M)["result"] == "reference")
		}
		v, _ := h.plugin("/poll", m)
		must(t, v["job"] == nil)
		r := M{"id": j["id"], "session": m["session"], "ok": true, "data": M{"result": []string{"reference", "drawn"}[ix]}}
		for i := 0; i < 2; i++ {
			_, code = h.plugin("/result", r)
			must(t, code == 200)
		}
	}
	wg.Wait()
	h.sessions["demo-source"].seen = time.Now().Add(-2 * ttl)
	_, e = h.execute("apply", doc)
	must(t, e != nil)
	h.plugin("/poll", ref)
	must(t, len(h.sessions) == 2)
	h.plugin("/leave", ref)
	must(t, len(h.sessions) == 1)
}
func TestStdioInstall(t *testing.T) {
	dir = t.TempDir()
	t.Setenv("CODEX_HOME", dir)
	must(t, installMCP() == nil && installMCP() == nil)
	f, _ := os.Open(path("config.toml"))
	defer f.Close()
	data, _ := io.ReadAll(f)
	must(t, strings.Count(string(data), "[mcp_servers.figma_link]") == 1)
	must(t, len(tools()) == 9)
	_ = http.StatusOK
}
