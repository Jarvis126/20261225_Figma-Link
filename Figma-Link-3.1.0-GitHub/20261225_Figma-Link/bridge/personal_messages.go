package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
)

// The macOS window gets a new capability on every load. There is no management
// HTTP listener or address to hand off to another app.
type windowRequest struct {
	ID     int64  `json:"id"`
	Ticket string `json:"ticket"`
	Route  string `json:"route"`
	Data   M      `json:"data"`
}
type windowReply struct {
	ticket, script string
}

func decodeWindowRequest(raw []byte, ticket string) (windowRequest, error) {
	var req windowRequest
	if len(raw) > 65536 || json.Unmarshal(raw, &req) != nil || req.ID < 1 || req.ID > 1<<53-1 ||
		!equal(ticket, req.Ticket) || !validKey.MatchString(req.Route) {
		return windowRequest{}, errors.New("窗口消息无效")
	}
	return req, nil
}
func (p *personal) handleWindowRequest(req windowRequest) windowReply {
	var err error
	var raw M
	if req.Route == "targets" || req.Route == "media" {
		raw, err = p.designData("/"+req.Route, req.Data, "")
	} else if req.Route != "state" {
		err = p.action("/"+req.Route, req.Data)
	}
	data := []byte("null")
	if err == nil {
		if raw == nil {
			raw = p.state()
		}
		data, err = json.Marshal(raw)
	}
	msg := ""
	if err != nil {
		msg = err.Error()
		data = []byte("null")
	}
	desc, _ := json.Marshal(msg)
	return windowReply{req.Ticket, fmt.Sprintf("window.flReceive(%d,%s,%s)", req.ID, data, desc)}
}
func windowHTML(ticket string) string {
	secret, _ := json.Marshal(ticket)
	// No external assets, forms, child frames or network requests from this UI.
	head := `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'"><script>window.__FL_DESKTOP__=true;window.__FL_TICKET__=` + string(secret) + `</script>`
	return string(bytes.Replace(personalUI, []byte(`<meta charset="utf-8">`), []byte(head), 1))
}
