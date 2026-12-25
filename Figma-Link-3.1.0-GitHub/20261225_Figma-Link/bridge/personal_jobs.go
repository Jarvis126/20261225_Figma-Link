package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

var userStop = errors.New("操作已停止。已发出的写入请先核对画布，再决定是否重试。")
var needPlugin = errors.New("请在对应的 Figma 文件运行 Figma Link 并确认链接，应用会自动恢复连接")

func (p *personal) progress(stage string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.active.Stage = stage
}
func (p *personal) choose(raw, node string) (string, string, error) {
	f, id, e := parseLink(raw)
	if e != nil {
		return "", "", e
	}
	if node != "" {
		node = strings.ReplaceAll(node, "-", ":")
		if !validNode.MatchString(node) || id != "" && node != id {
			return "", "", errors.New("目标节点与画板链接不一致")
		}
		id = node
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	f, e = p.add(f)
	if e != nil {
		return "", "", e
	}
	if f.Off {
		return "", "", errors.New("文件已手动断开，需先在 Mac 上重新连接")
	}
	f.Updated = time.Now().Unix()
	return f.Key, id, nil
}
func (p *personal) local(key, op string, a M) (M, error) {
	p.mu.Lock()
	f := p.Files[key]
	if !f.live() {
		p.mu.Unlock()
		return nil, needPlugin
	}
	sid := f.session
	stop := p.stop
	p.mu.Unlock()
	select {
	case <-stop:
		return nil, userStop
	default:
	}
	return p.a.h.callUntil(sid, op, a, stop)
}
func (p *personal) access(key, op string, a M, cached bool) (M, error) {
	id := str(a, "id")
	b, _ := json.Marshal(a)
	k := key + "/" + op + "/" + digest(b)
	p.mu.Lock()
	f := p.Files[key]
	if f == nil || f.Off {
		p.mu.Unlock()
		return nil, userStop
	}
	local := f.live()
	epoch := f.epoch
	stop := p.stop
	p.mu.Unlock()
	var d M
	var e error
	if local {
		d, e = p.local(key, op, a)
	} else if op == "read" || op == "spec" {
		d, e = p.cloud(key, id, op, a)
	} else {
		e = needPlugin
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Files[key] != f || f.Off || epoch != f.epoch {
		return nil, userStop
	}
	select {
	case <-stop:
		return nil, userStop
	default:
	}
	if op == "spec" || op == "read" {
		if e == nil {
			if len(p.cache) >= 40 {
				for old := range p.cache {
					delete(p.cache, old)
					break
				}
			}
			p.cache[k] = memoryRead{d, time.Now()}
		} else if cached && !local && (e == needPlugin || e == noNetwork) {
			if c, ok := p.cache[k]; ok && time.Since(c.when) < 30*time.Minute {
				return M{"cacheOnly": true, "asOf": c.when, "data": c.data, "note": "仅供分析，已暂停写入。恢复后需重新读取。"}, nil
			}
		}
	}
	return d, e
}
func (p *personal) ask(action, key, node, layer, layerName string, changes any) (string, error) {
	p.mu.Lock()
	if p.Files[key] == nil || p.Files[key].Off {
		p.mu.Unlock()
		return "", userStop
	}
	review := M{"id": random(12), "action": action, "key": key, "node": node, "layer": layer, "layerName": layerName, "changes": changes, "name": p.Files[key].Name}
	c := make(chan string, 1)
	p.approval = c
	p.review = review
	p.active.Stage = "等待你确认"
	stop := p.stop
	p.notice("有设计操作需要确认")
	p.open("tasks")
	p.mu.Unlock()
	defer func() { p.mu.Lock(); p.review = nil; p.approval = nil; p.mu.Unlock() }()
	select {
	case answer := <-c:
		if answer == "approve" || answer == "copy" && action != "删除图层" {
			return answer, nil
		}
		return "", errors.New("已取消，本次未写入")
	case <-stop:
		return "", userStop
	case <-time.After(40 * time.Second):
		return "", errors.New("确认超时，未执行高风险操作")
	}
}
func (p *personal) run(j M) (out M, err error) {
	op := str(j, "op")
	a, ok := j["args"].(M)
	if !ok {
		return nil, errors.New("请求无效")
	}
	name := map[string]string{"read": "读取画板", "spec": "读取设计规范", "search": "查找图层和组件", "audit": "检查布局与规范", "screenshot": "导出画板截图", "apply": "新增设计画板", "edit": "修改指定图层"}[op]
	if name == "" {
		return nil, errors.New("未知任务")
	}
	p.mu.Lock()
	if p.active != nil || p.designActive != "" {
		p.mu.Unlock()
		return nil, errors.New("已有任务执行中")
	}
	t := &record{At: time.Now().Unix(), ID: str(j, "id"), Time: time.Now().Format("01-02 15:04"), Name: name, Stage: "定位文件"}
	p.active = t
	p.Tasks = append([]*record{t}, p.Tasks...)

	p.stop = make(chan struct{})
	stop := p.stop
	p.save()
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if err != nil {
			t.Failed = true
			t.Error = err.Error()
			t.Stage = "需处理"
			if err == userStop {
				t.Stage = "已停止"
			} else {
				p.notice(t.Name + "未完成")
			}
		} else {
			t.Done = true
			t.Stage = "已完成"
			if out["cacheOnly"] == true {
				t.Stage = "仅缓存"
				t.Detail = "仅供分析，未使用缓存写入。"
			}
			if out["conflict"] == true {
				t.Detail = "原画板已变化，已基于最新内容创建副本。"
			}
			if out["copied"] == true && t.Detail == "" {
				t.Detail = "已保留原稿，修改写入副本。"
			}
			if rep, ok := out["audit"].(M); ok {
				t.Detail += fmt.Sprintf(" 检查 %v 个节点，%v 项需复核。", rep["checked"], rep["issueCount"])
			}
			if frames, ok := out["frames"].([]any); ok {
				for _, v := range frames {
					m, _ := v.(M)
					if id := str(m, "id"); validNode.MatchString(id) {
						t.Results = append(t.Results, id)
					}
				}
			}
			if len(t.Results) == 0 && t.Node != "" && out["deleted"] != true {
				t.Results = []string{t.Node}
			}
			if op == "apply" || op == "edit" || op == "audit" {
				p.notice(t.Name + "已完成")
			}
		}
		p.active = nil
		p.stop = nil
		p.save()
	}()
	key, id, e := p.choose(str(a, "session"), str(a, "id"))
	if e != nil {
		return nil, e
	}
	p.mu.Lock()
	t.Key = key
	t.Node = id
	p.mu.Unlock()
	if id == "" && op != "search" && op != "spec" && op != "read" {
		return nil, errors.New("请提供目标画板链接，任务不会使用当前选区")
	}
	for _, reserved := range []string{"design31", "expand", "fallback", "replaceIds", "replaceRequestId", "replaceRevisions", "approved"} {
		delete(a, reserved)
	}
	delete(a, "reference")
	delete(a, "save")
	delete(a, "snapshot")
	a["id"] = id
	write := op == "apply" || op == "edit"
	if write && !validRequest.MatchString(str(a, "requestId")) {
		return nil, errors.New("缺少有效请求编号")
	}
	if write {
		until := time.Now().Add(14 * time.Second)
		for {
			p.mu.Lock()
			ok := p.Files[key].live() && p.remote
			p.mu.Unlock()
			if ok {
				break
			}
			if time.Now().After(until) {
				return nil, needPlugin
			}
			p.progress("等待目标文件恢复连接")
			select {
			case <-stop:
				return nil, userStop
			case <-time.After(300 * time.Millisecond):
			}
		}
	}
	ref := str(a, "referenceSession")
	if (op == "apply" || op == "audit") && ref != "" {
		rk, rid, e := p.choose(ref, str(a, "referenceId"))
		if e != nil {
			return nil, e
		}
		p.mu.Lock()
		t.Ref = rk
		p.mu.Unlock()
		p.progress("核对指定参考")
		spec, e := p.access(rk, "spec", M{"id": rid, "queries": inferQueries(a)}, false)
		if e != nil {
			return nil, fmt.Errorf("参考文件未能实时读取，已停止。%w", e)
		}
		a["reference"] = spec
	} else if str(a, "referenceId") != "" {
		return nil, errors.New("请明确指定参考文件")
	}
	if op == "edit" {
		layer := strings.ReplaceAll(str(a, "layer"), "-", ":")
		if layer == "" {
			layer = id
		}
		if !validNode.MatchString(layer) || str(a, "revision") == "" {
			return nil, errors.New("请先读取目标画板，提供版本与明确的图层编号")
		}
		a["layer"] = layer
		p.progress("检查目标和原稿版本")
		d, e := p.local(key, "inspect", M{"id": id, "layer": layer})
		if e != nil {
			return nil, e
		}
		mode := str(a, "mode")
		risk := ""
		switch mode {
		case "delete":
			risk = "删除图层"
		case "replace":
			risk = "覆盖原稿"
		case "edit":
			if d["component"] == true {
				risk = "修改主组件"
			}
		case "copy":
		default:
			return nil, errors.New("编辑类型无效")
		}
		if risk != "" {
			resp, e := p.ask(risk, key, id, layer, str(d, "layer"), a["changes"])
			if e != nil {
				return nil, e
			}
			if resp == "copy" {
				a["mode"] = "copy"
			} else {
				a["approved"] = true
			}
		}
	}
	p.progress(name)
	if !write {
		return p.access(key, op, a, true)
	}
	p.mu.Lock()
	online := p.remote && time.Since(p.seen) < 9*time.Second
	p.mu.Unlock()
	if !online {
		return nil, errors.New("开发机连接已中断，恢复后请重新核对再写入")
	}
	out, err = p.local(key, op, a)
	p.mu.Lock()
	for k := range p.cache {
		if strings.HasPrefix(k, key+"/") {
			delete(p.cache, k)
		}
	}
	p.mu.Unlock()
	return out, err
}
