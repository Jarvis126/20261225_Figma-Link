package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Only the local control socket can create parcels. The authenticated desktop
// sync channel is the sole consumer. Never persist permission to execute.
type immediatePermit struct {
	until     time.Time
	key, live string
}
type designRelay struct {
	live                M
	channel, lastParcel string
	onlineDesigns       []M
	immediate           map[string]immediatePermit
}
type parcel struct {
	Data    M      `json:"data"`
	Digest  string `json:"digest"`
	Created int64  `json:"created"`
}

const designLimit = 9 << 20

func designDigest(m M) string { b, _ := json.Marshal(m); return digest(b) }
func designScope() (string, error) {
	var device string
	if load("desktop-trust.json", &device) != nil || device == "" {
		return "", errors.New("请先登记个人版 Mac")
	}
	return filepath.Join("delivery", digest([]byte(device))), nil
}
func outbox(scope string) []string {
	list, _ := os.ReadDir(path(scope))
	out := []string{}
	for _, f := range list {
		if strings.HasSuffix(f.Name(), ".parcel") {
			out = append(out, filepath.Join(scope, f.Name()))
		}
	}
	return out
}
func (h *hub) enqueueDesign(m M) (M, error) {
	_, _, err := parseDesign(m)
	if err != nil {
		return nil, err
	}
	scope, e := designScope()
	if e != nil {
		return nil, e
	}
	id := str(m, "requestId")
	h.mu.Lock()
	defer h.mu.Unlock()
	if err = os.MkdirAll(path(scope), 0700); err != nil {
		return nil, err
	}
	file := filepath.Join(scope, digest([]byte(id)))
	hash := designDigest(m)
	var receipt string
	var item parcel
	if e = load(file+".receipt", &receipt); e == nil {
		if receipt != hash {
			return nil, errors.New("该请求编号已用于其他内容，请使用新编号")
		}
		return M{"id": id, "delivered": true, "duplicate": true}, nil
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	if e = load(file+".parcel", &item); e == nil {
		if item.Digest != hash {
			return nil, errors.New("已排队的任务与当前内容不一致")
		}
		return M{"id": id, "queued": true, "duplicate": true}, nil
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	if len(outbox(scope)) >= 100 {
		return nil, errors.New("已有 100 个任务等待签收，请先连接 Mac")
	}
	if e = save(file+".parcel", parcel{m, hash, time.Now().Unix()}); e != nil {
		return nil, e
	}
	s := h.sessions[macChannel]
	direct := false
	if str(m, "mode") == "direct" && s != nil && s.active == nil && h.channel != "" && time.Since(s.seen) < 4*time.Second {
		f, _, _ := parseLink(str(m, "session"))
		for _, row := range s.files {
			if str(h.live, f.Key) != "" && str(row, "session") == "file:"+f.Key && str(row, "access") == "本地已连接" {
				if h.immediate == nil {
					h.immediate = map[string]immediatePermit{}
				}
				h.immediate[hash] = immediatePermit{time.Now().Add(5 * time.Second), f.Key, str(h.live, f.Key)}
				direct = true
				break
			}
		}
	}
	return M{"id": id, "queued": true, "directEligible": direct, "message": "已排队，请通过任务中心或 figma_status 核对实际导入结果。"}, nil
}
func (h *hub) deliverLocked(m, r M) {
	ch := str(m, "designChannel")
	if ch == "" || ch != h.channel {
		h.immediate = nil
		h.onlineDesigns = nil
	}
	h.channel = ch
	h.live, _ = m["designLive"].(M)
	if !validRequest.MatchString(ch) {
		return
	}
	scope, e := designScope()
	if e != nil {
		return
	}
	h.onlineDesigns = nil
	if tasks, ok := m["designs"].([]any); ok {
		for _, row := range tasks {
			if t, ok := row.(M); ok && len(h.onlineDesigns) < 30 {
				h.onlineDesigns = append(h.onlineDesigns, t)
			}
		}
	}
	if a, ok := m["ack"].(M); ok {
		file := filepath.Join(scope, digest([]byte(str(a, "id"))))
		var item parcel
		var receipt string
		if load(file+".receipt", &receipt) != nil && load(file+".parcel", &item) == nil && item.Digest == str(a, "digest") && str(item.Data, "requestId") == str(a, "id") {
			if save(file+".receipt", item.Digest) == nil {
				receipt = item.Digest
			}
		}
		if receipt != "" && receipt == str(a, "digest") {
			if e = os.Remove(path(file + ".parcel")); e == nil || os.IsNotExist(e) {
				r["accepted"] = receipt
			}
		}
	}
	if r["job"] != nil {
		return
	}
	files := outbox(scope)
	for i, file := range files {
		if file == h.lastParcel {
			files = append(files[i+1:], files[:i+1]...)
			break
		}
	}
	for _, file := range files {
		var item parcel
		if load(file, &item) != nil || designDigest(item.Data) != item.Digest {
			continue
		}
		h.lastParcel = file
		r["delivery"] = item
		if permit, ok := h.immediate[item.Digest]; ok {
			delete(h.immediate, item.Digest)
			if m["busy"] != true && time.Now().Before(permit.until) && permit.live == str(h.live, permit.key) {
				r["directLive"] = permit.live
				r["direct"] = true
			}
		}
		break
	}
}
func submitDesign() error {
	if len(os.Args) != 3 {
		return errors.New("用法 figma-link design 文件.json 或 figma-link design -")
	}
	f := os.Stdin
	if os.Args[2] != "-" {
		var e error
		f, e = os.Open(os.Args[2])
		if e != nil {
			return e
		}
		defer f.Close()
	}
	var m M
	b, e := io.ReadAll(io.LimitReader(f, designLimit+1))
	if e != nil || len(b) > designLimit || json.Unmarshal(b, &m) != nil || m == nil {
		return errors.New("设计包必须是 9 MiB 以内的 JSON 对象")
	}
	if !ensure() {
		return errors.New("连接服务未启动")
	}
	v, e := control("/call", M{"op": "design", "args": m})
	if e != nil {
		return e
	}
	if msg := str(v, "error"); msg != "" {
		return fmt.Errorf("%s", msg)
	}
	return json.NewEncoder(os.Stdout).Encode(v["data"])
}
