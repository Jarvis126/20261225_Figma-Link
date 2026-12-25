package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (p *personal) pluginDesign(route string, m M) (M, int) {
	key, sid := str(m, "key"), str(m, "session")
	p.mu.Lock()
	f := p.Files[key]
	d := p.findDesign(str(m, "id"))
	if !f.supportsDesign() || f.session != sid || (route != "/targets" && (d == nil || d.Target != "" && d.Target != key)) {
		p.mu.Unlock()
		return M{"error": "当前连接与设计任务不匹配"}, 403
	}
	if route == "/design" {
		defer p.mu.Unlock()
		if str(m, "action") != "start" || str(m, "target") != "" && str(m, "target") != key {
			return M{"error": "请在 Mac 上确认此操作"}, 403
		}
		m["target"] = key
		if e := p.startDesignLocked(d, m); e != nil {
			return M{"error": e.Error()}, 400
		}
		return M{"ok": true}, 200
	}
	p.mu.Unlock()
	v, e := p.designData(route, m, sid)
	if e != nil {
		return M{"error": e.Error()}, 400
	}
	return v, 200
}
func (p *personal) designData(route string, m M, sid string) (M, error) {
	p.mu.Lock()
	key := str(m, "key")
	f := p.Files[key]
	if sid != "" && (!f.supportsDesign() || f.session != sid) {
		p.mu.Unlock()
		return nil, needPlugin
	}
	if route == "/media" {
		defer p.mu.Unlock()
		d := p.findDesign(str(m, "id"))
		bad := errors.New("该图片不可用")
		if d == nil || sid != "" && d.Target != "" && d.Target != key {
			return nil, bad
		}
		index, ok := m["index"].(float64)
		i := int(index)
		kind := str(m, "kind")
		if !ok || index != float64(i) || i < 0 || !(kind == "shot" && i < d.Shots || kind == "preview" && i < d.Previews) {
			return nil, bad
		}
		var data M
		if load(d.file(fmt.Sprint(kind, i)), &data) != nil {
			return nil, bad
		}
		return data, nil
	}
	if !f.supportsDesign() {
		p.mu.Unlock()
		return nil, errors.New("请在目标文件运行并关联 3.1.0 插件")
	}
	page := str(m, "page")
	if page != "" && !validNode.MatchString(page) {
		p.mu.Unlock()
		return nil, errors.New("无效页面")
	}
	session := f.session
	p.mu.Unlock()
	deadline := make(chan struct{})
	timer := time.AfterFunc(20*time.Second, func() { close(deadline) })
	defer timer.Stop()
	v, e := p.a.h.callUntil(session, "targets", M{"page": page}, deadline)
	if e == userStop {
		return nil, errors.New("页面列表读取超时，请重新检测")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Files[key] != f || !f.supportsDesign() || session != f.session {
		return nil, needPlugin
	}
	return v, e
}
func (p *personal) designAction(route string, m M) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if route == "/storage" {
		return p.storageActionLocked(m)
	}
	d := p.findDesign(str(m, "id"))
	if d == nil {
		return errors.New("找不到该设计任务")
	}
	switch str(m, "action") {
	case "star":
		d.Star = !d.Star
		return p.save()
	case "delete":
		if d.State == "running" || m["confirmed"] != true {
			return errors.New("请先停止任务并确认移除")
		}
		prev := p.Designs
		for i, item := range p.Designs {
			if d == item {
				p.Designs = append(append([]*designItem{}, prev[:i]...), prev[i+1:]...)
				break
			}
		}
		if e := p.save(); e != nil {
			p.Designs = prev
			return e
		}
		return os.RemoveAll(filepath.Dir(path(d.file("source"))))
	case "stop":
		if p.designActive != d.ID {
			return errors.New("任务已结束")
		}
		p.pauseDesignsLocked(d.Target)
		return nil
	case "copy":
		var data M
		if d.SourceGone || load(d.file("source"), &data) != nil {
			return errors.New("设计源文件已清理")
		}
		for _, k := range []string{"session", "id", "section", "page", "placement", "x", "y", "mode"} {
			delete(data, k)
		}
		data["requestId"] = "copy-" + random(14)
		data["version"] = d.Version + " · 副本"
		var images, zones []any
		for i := 0; i < d.Previews; i++ {
			var v M
			if e := load(d.file(fmt.Sprint("preview", i)), &v); e != nil {
				return e
			}
			images = append(images, v["src"])
			zones = append(zones, v["hotspots"])
		}
		if len(images) > 0 {
			data["previews"] = images
			data["hotspots"] = zones
		}
		copy, _, e := parseDesign(data)
		if e != nil {
			return e
		}
		return p.storeDesignLocked(copy, data)
	default:
		return p.startDesignLocked(d, m)
	}
}
func (p *personal) startDesignLocked(d *designItem, m M) error {
	if p.designActive != "" || p.active != nil {
		return errors.New("已有任务执行中，请稍后再试")
	}
	action := str(m, "action")
	invalid := errors.New("任务状态已变化，请刷新后核对")
	if d.ReplaceRequest != "" && action != "check" {
		return invalid
	}
	switch action {
	case "shots":
		if d.State != "done" || len(d.Results) == 0 {
			return invalid
		}
	case "check":
		if d.Fault != "unknown" && d.Fault != "partial" {
			return invalid
		}
	case "expand", "fallback":
		if m["confirmed"] != true || action == "expand" && d.Fault != "space" || action == "fallback" && d.Fault != "fallback" {
			return invalid
		}
	case "replace":
		if d.State != "done" || len(d.Results) == 0 || m["confirmed"] != true {
			return errors.New("需要再次确认覆盖同一版本")
		}
	case "start":
		if d.State != "pending" && d.State != "error" || d.Fault == "unknown" || d.Fault == "partial" {
			return invalid
		}
	default:
		return errors.New("未知导入操作")
	}
	old := *d
	next := old
	if key := str(m, "target"); key != "" {
		if d.Target != "" && d.Target != key {
			return errors.New("指定文件不可更改，请新建副本")
		}
		next.Target = key
	}
	if node := str(m, "node"); node != "" {
		if d.Node != "" && d.Node != node {
			return errors.New("指定节点不可更改，请新建副本")
		}
		next.Node = node
	}
	if !validNode.MatchString(next.Node) {
		return errors.New("请选择目标页面、分区或画板")
	}
	f := p.Files[next.Target]
	if !f.supportsDesign() {
		return errors.New("请先在对应文件关联 Figma Link 3.1.0")
	}
	if action == "start" || action == "replace" {
		next.Expand = false
		next.Fallback = false
	}
	if action == "start" {
		if section := str(m, "section"); section != "" {
			if !validTitle(section) {
				return errors.New("新分区名称无效")
			}
			next.Section = section
		}
		if choice := str(m, "placement"); choice != "" {
			switch choice {
			case "auto", "right":
			case "point":
				x, ok := m["x"].(float64)
				y, ok2 := m["y"].(float64)
				if !ok || !ok2 {
					return errors.New("请填写位置坐标")
				}
				next.X = x
				next.Y = y
			default:
				return errors.New("放置方式无效")
			}
			next.Placement = choice
		}
		if name := str(m, "page"); name != "" && validTitle(name) {
			next.Page = name
		}
	}
	data := M{}
	if action != "shots" && (d.SourceGone || load(d.file("source"), &data) != nil) {
		return errors.New("设计源文件不可用")
	}
	if action == "replace" {
		next.ReplaceRequest = d.Request
		next.ReplaceRevisions = d.Revisions
		next.ReplaceIDs = nil
		for _, item := range d.Results {
			next.ReplaceIDs = append(next.ReplaceIDs, str(item, "id"))
		}
		next.Request = "replace-" + random(14)
	}
	if action == "expand" {
		next.Expand = true
	}
	if action == "fallback" {
		next.Fallback = true
	}
	// Consent belongs to this attempt only. No permission bits from the parcel.
	data["design31"] = true
	data["requestId"] = next.Request
	data["id"] = next.Node
	data["section"] = next.Section
	data["placement"] = next.Placement
	data["x"] = next.X
	data["y"] = next.Y
	data["expand"] = next.Expand
	data["fallback"] = next.Fallback
	if action == "replace" {
		data["replaceIds"] = next.ReplaceIDs
		data["replaceRevisions"] = next.ReplaceRevisions
		data["replaceRequestId"] = next.ReplaceRequest
		data["approved"] = true
	}
	next.State = "running"
	next.Step = "核对目标和依赖"
	next.Progress = 8
	next.Error = ""
	next.Fault = ""
	*d = next
	if e := p.save(); e != nil {
		*d = old
		return e
	}
	p.designActive = d.ID
	p.designStop = make(chan struct{})
	go p.executeDesign(d, action, data, f.session, p.designStop)
	return nil
}
func (d *designItem) keepPrevious(reason string) {
	d.Request = d.ReplaceRequest
	d.ReplaceIDs = nil
	d.ReplaceRevisions = nil
	d.ReplaceRequest = ""
	d.State = "done"
	d.Step = "本次覆盖未完成"
	d.Note += " 覆盖未完成，保留上次结果。" + reason
	d.Error = ""
	d.Fault = ""
	d.Progress = 100
}
func designFault(err error) string {
	msg := err.Error()
	for _, v := range [][2]string{{"不完整", "partial"}, {"未知", "unknown"}, {"断开", "unknown"}, {"停止", "unknown"}, {"返回格式", "unknown"}, {"超时", "unknown"}, {"候选", "fallback"}, {"字体", "font"}, {"组件", "component"}, {"空间不足", "space"}, {"离线", "unknown"}} {
		if strings.Contains(msg, v[0]) {
			return v[1]
		}
	}
	return "failure"
}
func (p *personal) executeDesign(d *designItem, action string, data M, sid string, stop <-chan struct{}) {
	p.mu.Lock()
	defer func() {
		p.designActive = ""
		p.designStop = nil
		if e := p.save(); e != nil {
			p.notice("任务结果保存失败，请先核对画布")
		} else {
			p.notice(d.Name + " · " + d.Step)
		}
		p.mu.Unlock()
	}()
	call := func(op string, a M) (M, error) {
		f := p.Files[d.Target]
		if !f.supportsDesign() || f.session != sid {
			return nil, userStop
		}
		select {
		case <-stop:
			return nil, userStop
		default:
		}
		p.mu.Unlock()
		v, e := p.a.h.callUntil(sid, op, a, stop)
		p.mu.Lock()
		if p.Files[d.Target] != f || f.session != sid {
			return nil, userStop
		}
		return v, e
	}
	if action != "shots" {
		op := "apply"
		if action == "check" {
			op = "verify"
			d.Step = "检查画布"
		} else {
			d.Step = "正在导入"
		}
		d.Progress = 30
		out, e := call(op, data)
		for k := range p.cache {
			if strings.HasPrefix(k, d.Target+"/") {
				delete(p.cache, k)
			}
		}
		if e != nil {
			d.State = "error"
			d.Step = "需处理"
			d.Error = e.Error()
			d.Fault = designFault(e)
			if op == "verify" {
				d.Fault = "unknown"
			} else if d.ReplaceRequest != "" && d.Fault != "unknown" && d.Fault != "partial" {
				d.keepPrevious(e.Error())
			}
			return
		}
		raw, ok := out["frames"].([]any)
		if op == "verify" && ok && len(raw) == 0 && out["complete"] == false {
			if d.ReplaceRequest != "" {
				d.keepPrevious("未找到本次写入，请重新确认覆盖。")
				return
			}
			d.State = "pending"
			d.Step = "未找到历史写入，请确认后再试"
			d.Progress = 0
			return
		}
		results := []M{}
		for _, v := range raw {
			row, _ := v.(M)
			id := str(row, "id")
			if validNode.MatchString(id) {
				results = append(results, M{"name": str(row, "name"), "id": id, "url": p.Files[d.Target].linkURL(id)})
			}
		}
		if out["complete"] != true || len(results) != len(d.Frames) || str(out, "requestId") != d.Request {
			d.State = "error"
			d.Fault = "partial"
			d.Error = "未能核实全部画板，请检查原稿，或另建副本"
			d.Step = "需核对"
			return
		}
		d.Results = results
		d.Revisions, _ = out["revisions"].([]any)
		d.ReplaceIDs = nil
		d.ReplaceRequest = ""
		d.ReplaceRevisions = nil
		d.Expand = false
		d.Fallback = false
		if out["copied"] == true {
			d.Note += " 原稿已变化，已保留原稿并生成副本。"
		}
		if warnings, ok := out["warnings"].([]any); ok {
			for _, v := range warnings {
				if s, ok := v.(string); ok && len(d.Note) < 2400 {
					d.Note += " " + s
				}
			}
		}
		if audit, ok := out["audit"].(M); ok && audit["issueCount"] != nil {
			d.Note += fmt.Sprintf(" 布局检查有 %v 项需复核。", audit["issueCount"])
		}
		d.Finished = time.Now().Unix()
		for i := 0; i < d.Shots; i++ {
			os.Remove(path(d.file(fmt.Sprint("shot", i))))
		}
		d.Shots = 0
		d.ShotBytes = 0
		p.save()
	}
	d.Step = "生成画布截图"
	d.Progress = 70
	for i := d.Shots; i < len(d.Results); i++ {
		shot, e := call("screenshot", M{"id": d.Results[i]["id"], "scale": 0.5})
		src := "data:image/png;base64," + str(shot, "data")
		if e == nil && !mediaOK(src) {
			e = errors.New("截图格式无效")
		}
		if e == nil {
			var n int64
			n, e = saveDesignFile(d.file(fmt.Sprint("shot", i)), M{"src": src, "hotspots": []any{}})
			if e == nil {
				d.Shots++
				d.ShotBytes += n
				d.PreviewGone = false
				d.Progress = 70 + 30*d.Shots/len(d.Results)
			}
		}
		if e != nil {
			d.State = "done"
			d.Step = "已导入，待补截图"
			d.Fault = "shot"
			d.Error = e.Error()
			return
		}
	}
	d.State = "done"
	d.Step = "已完成"
	d.Progress = 100
}
