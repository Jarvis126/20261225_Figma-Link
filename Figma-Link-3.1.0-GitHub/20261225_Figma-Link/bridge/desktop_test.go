package main

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestEnrolledDevice(t *testing.T) {
	dir = t.TempDir()
	client, e := issue()
	must(t, e == nil)
	dir = t.TempDir()
	server, e := issue()
	must(t, e == nil)
	h := newHub()
	s := httptest.NewUnstartedServer(&gateway{h: h, lan: true})
	s.TLS = &tls.Config{Certificates: []tls.Certificate{server}, ClientAuth: tls.RequestClientCert, MinVersion: tls.VersionTLS13}
	s.StartTLS()
	defer s.Close()
	remote := target{Addr: strings.TrimPrefix(s.URL, "https://"), Pin: digest(server.Certificate[0])}
	good := remote.deviceClient(&client)
	_, code := remote.send(good, "/state", M{})
	must(t, code == 401)
	must(t, save("desktop-trust.json", digest(client.Certificate[0])) == nil)
	_, code = remote.send(remote.client(), "/state", M{})
	must(t, code == 401)
	_, code = remote.send(remote.deviceClient(&server), "/state", M{})
	must(t, code == 401)
	_, code = remote.send(good, "/poll", M{"session": "desktop-q1", "role": "reference"})
	must(t, code == 200)
	_, code = remote.send(good, "/call", M{})
	must(t, code == 404)
	_, code = remote.send(good, "/pair", M{})
	must(t, code == 403)
	os.Remove(path("desktop-trust.json"))
	_, code = remote.send(good, "/state", M{})
	must(t, code == 401)
}
func TestWebApp(t *testing.T) {
	c := &console{origin: "http://127.0.0.1:23450", key: random(24), mode: "desktop", last: M{}, seen: time.Now()}
	for _, tcase := range []struct {
		origin, key string
		status      int
	}{{c.origin, c.key, 200}, {c.origin, "bad", 403}, {"null", c.key, 403}, {"https://other.example", c.key, 403}} {
		r := httptest.NewRequest(http.MethodPost, "/state", nil)
		r.Host = "127.0.0.1:23450"
		r.Header.Set("Origin", tcase.origin)
		r.Header.Set("X-Link-Session", tcase.key)
		w := httptest.NewRecorder()
		c.ServeHTTP(w, r)
		must(t, w.Code == tcase.status)
		must(t, !strings.Contains(w.Body.String(), c.key))
	}
}
