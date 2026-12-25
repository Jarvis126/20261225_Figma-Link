//go:build !darwin

package main

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
)

// Linux integration tests drive the UI without macOS frameworks.
func (p *personal) runDesktop(background bool) error {
	a := p.a
	ui, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return e
	}
	defer ui.Close()
	a.key = random(24)
	a.origin = "http://" + ui.Addr().String()
	address := a.origin + "/#" + a.key
	if e = save("personal-url.json", address); e != nil {
		return e
	}
	defer os.Remove(path("personal-url.json"))

	go server(p).Serve(ui)
	<-a.exit
	return nil
}
func startupError(err error) {}
func (p *personal) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a := p.a
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
	if "http://"+r.Host != a.origin || r.URL.IsAbs() || r.URL.RawPath != "" || r.URL.RawQuery != "" {
		http.NotFound(w, r)
		return
	}
	if r.Method == "GET" && r.URL.Path == "/" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(personalUI)
		return
	}
	if r.Method != "POST" || r.Header.Get("Origin") != a.origin || !equal(r.Header.Get("X-Link-Session"), a.key) {
		reply(w, 403, M{})
		return
	}
	var m M
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&m) != nil {
		reply(w, 400, M{})
		return
	}
	if r.URL.Path == "/targets" || r.URL.Path == "/media" {
		data, e := p.designData(r.URL.Path, m, "")
		if e != nil {
			reply(w, 400, M{"error": e.Error()})
			return
		}
		reply(w, 200, data)
		return
	}
	if r.URL.Path != "/state" {
		if e := p.action(r.URL.Path, m); e != nil {
			reply(w, 400, M{"error": e.Error()})
			return
		}
	}
	reply(w, 200, p.state())
}
