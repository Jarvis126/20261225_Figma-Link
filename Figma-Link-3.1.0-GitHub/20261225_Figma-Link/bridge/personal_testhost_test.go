//go:build !darwin

package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTesthostSession(t *testing.T) {
	p := sample(t)
	for _, tc := range []struct {
		origin, key string
		code        int
	}{{"null", p.a.key, 403}, {p.a.origin, "wrong", 403}, {p.a.origin, p.a.key, 200}} {
		r := httptest.NewRequest("POST", p.a.origin+"/state", strings.NewReader("{}"))
		r.URL.Scheme = ""
		r.URL.Host = ""
		r.Header.Set("Origin", tc.origin)
		r.Header.Set("X-Link-Session", tc.key)
		w := httptest.NewRecorder()
		p.ServeHTTP(w, r)
		must(t, w.Code == tc.code && !strings.Contains(w.Body.String(), p.a.key))
	}
}
