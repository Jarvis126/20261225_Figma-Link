package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWindowTransport(t *testing.T) {
	ticket := random(18)
	payload := func(id int, key, route string) []byte {
		raw, _ := json.Marshal(M{"ticket": key, "id": id, "route": route, "data": M{}})
		return raw
	}
	for _, s := range [][]byte{payload(0, ticket, "state"), payload(1, "stale", "quit"), payload(2, ticket, "/quit"), payload(3, ticket, "../open"), append(payload(4, ticket, "state"), make([]byte, 66000)...)} {
		if _, err := decodeWindowRequest(s, ticket); err == nil {
			t.Fatal("accepted invalid message")
		}
	}
	p := &personal{book: book{Files: map[string]*linked{"Mock": {Name: "</script>测试", Key: "Mock"}}}}
	req, err := decodeWindowRequest(payload(1, ticket, "state"), ticket)
	if err != nil {
		t.Fatal(err)
	}
	out := p.handleWindowRequest(req)
	if out.ticket != ticket || !strings.HasPrefix(out.script, "window.flReceive(1,") || strings.Contains(out.script, ticket) || strings.Contains(out.script, "</script>") || !strings.Contains(out.script, "测试") {
		t.Fatal("unsafe response")
	}
	html := windowHTML(ticket)
	for _, pin := range []string{"window.__FL_DESKTOP__=true", ticket, "connect-src 'none'", "window.flReceive"} {
		if !strings.Contains(html, pin) {
			t.Error("missing local window settings")
		}
	}
}
