package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type designBook struct {
	Designs []*designItem
	Retain  []int
}
type designRuntime struct {
	designActive, designChannel string
	designStop                  chan struct{}
	ack                         M
	nextClean, lastFailure      time.Time
}
type designItem struct {
	ID, Name, Series, Version, Note, Target, Page, Section, Node, Placement string
	Created, Finished                                                       int64
	Frames                                                                  []string
	State, Error, Fault, Step                                               string
	Progress                                                                int
	Results                                                                 []M
	Expand, Fallback                                                        bool
	Star, SourceGone, PreviewGone, Interactive, CanPlay                     bool
	Previews, Shots                                                         int
	X, Y                                                                    float64
	SourceBytes, PreviewBytes, ShotBytes                                    int64
	Request, Hash                                                           string
	Revisions                                                               []any
	ReplaceIDs                                                              []string
	ReplaceRequest                                                          string
	ReplaceRevisions                                                        []any
}

func (d *designItem) file(name string) string {
	return filepath.Join("designs", digest([]byte(d.ID)), name+".json")
}
func (d *designItem) row() M {
	return M{"id": d.ID, "name": d.Name, "series": d.Series, "version": d.Version, "note": d.Note, "target": d.Target, "page": d.Page, "section": d.Section, "node": d.Node, "placement": d.Placement, "x": d.X, "y": d.Y, "frames": d.Frames, "created": d.Created, "state": d.State, "star": d.Star, "error": d.Error, "fault": d.Fault, "step": d.Step, "progress": d.Progress, "results": append([]M{}, d.Results...), "sourceGone": d.SourceGone, "previewGone": d.PreviewGone, "previews": d.Previews, "shots": d.Shots, "interactive": d.Interactive, "canPlay": d.CanPlay, "size": d.SourceBytes + d.PreviewBytes + d.ShotBytes}
}
func (p *personal) findDesign(id string) *designItem {
	for _, d := range p.Designs {
		if d.ID == id {
			return d
		}
	}
	return nil
}
func (p *personal) designStateLocked(data M) {
	rows := []M{}
	for _, d := range p.Designs {
		rows = append(rows, d.row())
	}
	data["designs"] = rows
	data["storage"] = p.storageLocked()
	data["version"] = "3.1.0"
	data["build"] = 310
}
func (p *personal) pluginDesignsLocked(key string) []M {
	rows := []M{}
	for _, d := range p.Designs {
		if d.Target == key || d.Target == "" && d.State == "pending" {
			rows = append(rows, d.row())
		}
	}
	return rows
}
func (p *personal) initDesigns() {
	p.designChannel = random(16)
	if len(p.Retain) != 3 {
		p.Retain = []int{30, 90, 90}
	}
	for _, d := range p.Designs {
		if d.State == "running" {
			d.State = "error"
			d.Fault = "unknown"
			d.Error = "执行中断，请先检查画布"
			d.Step = "等待核对"
			if d.ReplaceRequest == "" && len(d.Results) == len(d.Frames) && d.Finished > 0 {
				d.State = "done"
				d.Fault = "shot"
				d.Error = "截图中断，可单独补截图"
			}
		}
	}
	p.cleanupLocked(nil)
}
func (p *personal) pauseDesignsLocked(key string) {
	if d := p.findDesign(p.designActive); d != nil && d.Target == key && p.designStop != nil {
		close(p.designStop)
		p.designStop = nil
	}
}
func (p *personal) syncPayload(m M) M {
	p.mu.Lock()
	defer p.mu.Unlock()
	if time.Now().After(p.nextClean) {
		if p.cleanupLocked(nil) == nil {
			p.save()
		}
	}
	if !p.remote {
		p.designChannel = random(16)
	}
	m["designChannel"] = p.designChannel
	// File identity alone is insufficient for direct delivery. Bind it to this
	// live plugin launch without forwarding session handles to the relay.
	live := M{}
	for key, f := range p.Files {
		if f.supportsDesign() {
			live[key] = digest([]byte(p.designChannel + ":" + f.session))
		}
	}
	m["designLive"] = live
	m["ack"] = p.ack
	if p.designActive != "" {
		m["busy"] = true
	}
	recent := []M{}
	for _, d := range p.Designs {
		if len(recent) < 30 || d.ID == p.designActive {
			recent = append(recent, M{"id": d.ID, "state": d.State, "target": d.Target, "fault": d.Fault, "results": d.Results, "shots": d.Shots})
		}
	}
	m["designs"] = recent
	return m
}
func (p *personal) acceptDelivery(r M) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.ack != nil && str(p.ack, "digest") == str(r, "accepted") {
		p.ack = nil
	}
	env, ok := r["delivery"].(M)
	if !ok {
		return
	}
	data, ok := env["data"].(M)
	if !ok || designDigest(data) != str(env, "digest") {
		return
	}
	id := str(data, "requestId")
	hash := str(env, "digest")
	ack := M{"id": id, "digest": hash}
	if old := p.findDesign(id); old != nil {
		if old.Hash == hash {
			p.ack = ack
		} else if time.Since(p.lastFailure) > time.Minute {
			p.lastFailure = time.Now()
			p.notice("同编号任务的内容不一致，已保留原版本，请更换任务编号")
		}
		return
	}
	d, f, e := parseDesign(data)
	if e == nil && f != nil && p.Files[f.Key] == nil && f.Name != "" && !p.Ignored[f.Key] {
		_, _ = p.add(f)
	}
	if e == nil {
		e = p.storeDesignLocked(d, data)
	}
	if e != nil {
		if time.Since(p.lastFailure) > time.Minute {
			p.lastFailure = time.Now()
			p.notice("设计稿尚未签收，" + e.Error())
		}
		return
	}
	p.ack = ack
	if r["direct"] == true && str(data, "mode") == "direct" && p.remote && time.Since(p.seen) < 5*time.Second && p.Files[d.Target].supportsDesign() && str(r, "directLive") == digest([]byte(p.designChannel+":"+p.Files[d.Target].session)) {
		if p.startDesignLocked(d, M{"action": "start"}) == nil {
			return
		}
	}
	p.notice("收到待导入设计稿 · " + d.Name)
}
func mediaOK(s string) bool {
	raw, ok := strings.CutPrefix(s, "data:image/png;base64,")
	if !ok {
		raw, ok = strings.CutPrefix(s, "data:image/jpeg;base64,")
	}
	if !ok {
		return false
	}
	b, e := base64.StdEncoding.DecodeString(raw)
	return e == nil && (strings.HasPrefix(string(b), "\x89PNG\r\n\x1a\n") || strings.HasPrefix(string(b), "\xff\xd8\xff"))
}
func parseDesign(m M) (*designItem, *linked, error) {
	bad := func(msg string) (*designItem, *linked, error) { return nil, nil, errors.New(msg) }
	for k := range m {
		switch k {
		case "requestId", "name", "version", "series", "session", "id", "page", "section", "placement", "note", "requirePage", "mode":
			if _, ok := m[k].(string); !ok || len(str(m, k)) > 1600 {
				return bad("设计字段无效 " + k)
			}
		case "frames", "links", "previews", "hotspots", "requireNodes":
			if _, ok := m[k].([]any); !ok {
				return bad("设计字段必须为数组 " + k)
			}
		case "x", "y", "margin":
			if _, ok := m[k].(float64); !ok {
				return bad("坐标必须为数字")
			}
		default:
			return bad("不支持的设计字段 " + k)
		}
	}
	b, e := json.Marshal(m)
	if e != nil || len(b) > designLimit {
		return bad("设计包超过 9 MiB")
	}
	id := str(m, "requestId")
	if !validRequest.MatchString(id) {
		return bad("缺少有效请求编号")
	}
	d := &designItem{ID: id, Hash: digest(b), Request: id, Name: str(m, "name"), Series: str(m, "series"), Version: str(m, "version"), Page: str(m, "page"), Note: str(m, "note"), Section: str(m, "section"), Placement: str(m, "placement"), Created: time.Now().Unix(), State: "pending", Step: "等待导入", Results: []M{}}
	var file *linked
	if raw := str(m, "session"); raw != "" {
		file, d.Node, e = parseLink(raw)
		if e != nil {
			return nil, nil, e
		}
		d.Target = file.Key
	}
	if node := strings.ReplaceAll(str(m, "id"), "-", ":"); node != "" {
		if file == nil || !validNode.MatchString(node) || d.Node != "" && d.Node != node {
			return bad("请核对目标文件和节点")
		}
		d.Node = node
	}
	switch str(m, "mode") {
	case "", "pending":
	case "direct":
		if d.Node == "" {
			return bad("直接导入必须指定文件和目标节点")
		}
	default:
		return bad("设计提交模式无效")
	}
	switch d.Placement {
	case "", "auto", "right":
	case "point":
		if m["x"] == nil || m["y"] == nil {
			return bad("请指定横纵坐标")
		}
	default:
		return bad("放置方式无效")
	}
	d.X, _ = m["x"].(float64)
	d.Y, _ = m["y"].(float64)
	if d.Section != "" && !validTitle(d.Section) {
		return bad("分区名称无效")
	}
	frames, _ := m["frames"].([]any)
	if len(frames) < 1 || len(frames) > 32 {
		return bad("请提供 1 至 32 张设计画板")
	}
	for _, v := range frames {
		frame, _ := v.(M)
		name := str(frame, "name")
		if name == "" || len(name) > 600 {
			return bad("请为每张画板设置名称")
		}
		d.Frames = append(d.Frames, name)
	}
	if d.Name == "" {
		d.Name = d.Frames[0]
	}
	if d.Series == "" {
		d.Series = d.Name
	}
	if d.Version == "" {
		d.Version = "V1"
	}
	links, _ := m["links"].([]any)
	d.CanPlay = len(links) > 0
	images, _ := m["previews"].([]any)
	d.Previews = len(images)
	if len(images) > len(frames) {
		return bad("预览图超过画板数量")
	}
	for _, v := range images {
		if s, _ := v.(string); !mediaOK(s) {
			return bad("预览图须为内嵌 PNG 或 JPEG")
		}
	}
	zones, _ := m["hotspots"].([]any)
	if len(zones) > len(images) {
		return bad("预览交互缺少对应图片")
	}
	for _, v := range zones {
		group, ok := v.([]any)
		if !ok || len(group) > 150 {
			return bad("交互热区格式无效")
		}
		for _, item := range group {
			z, _ := item.(M)
			for _, k := range []string{"x", "y", "width", "height", "to"} {
				if n, ok := z[k].(float64); !ok || n < 0 || k != "to" && n > 1 {
					return bad("交互热区范围无效")
				}
			}
			to := z["to"].(float64)
			if to != float64(int(to)) || to >= float64(len(images)) || z["x"].(float64)+z["width"].(float64) > 1.000001 || z["y"].(float64)+z["height"].(float64) > 1.000001 {
				return bad("交互目标或区域越界")
			}
			d.Interactive = true
		}
	}
	return d, file, nil
}
func saveDesignFile(name string, v any) (int64, error) {
	if e := save(name, v); e != nil {
		return 0, e
	}
	st, e := os.Stat(path(name))
	if e != nil {
		return 0, e
	}
	return st.Size(), nil
}
func (p *personal) storeDesignLocked(d *designItem, data M) (err error) {
	folder := filepath.Dir(path(d.file("source")))
	if err = os.MkdirAll(folder, 0700); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			os.RemoveAll(folder)
		}
	}()
	source := M{}
	for k, v := range data {
		if k != "previews" && k != "hotspots" {
			source[k] = v
		}
	}
	if d.SourceBytes, err = saveDesignFile(d.file("source"), source); err != nil {
		return err
	}
	zones, _ := data["hotspots"].([]any)
	images, _ := data["previews"].([]any)
	for i, img := range images {
		item := M{"src": img, "hotspots": []any{}}
		if i < len(zones) {
			item["hotspots"] = zones[i]
		}
		n, e := saveDesignFile(d.file(fmt.Sprint("preview", i)), item)
		if e != nil {
			return e
		}
		d.PreviewBytes += n
	}
	p.Designs = append([]*designItem{d}, p.Designs...)
	if err = p.save(); err != nil {
		p.Designs = p.Designs[1:]
	}
	return err
}
