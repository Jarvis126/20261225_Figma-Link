package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"html"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode"
)

//go:embed personal/index.html
var personalUI []byte

func isNew(e error) bool { return os.IsNotExist(e) }
func (p *personal) state() M {
	p.account.Lock()
	data := M{"cloud": p.account.Access != "" && p.account.errorText == "", "configured": p.account.Client != "", "authorizing": p.account.attempt != "", "authError": p.account.errorText}
	p.account.Unlock()
	p.mu.Lock()
	defer p.mu.Unlock()
	// Encode a snapshot while holding the task lock.
	var tasks []M
	raw, _ := json.Marshal(p.Tasks)
	json.Unmarshal(raw, &tasks)
	files := p.rows()
	for _, row := range files {
		f := p.Files[str(row, "key")]
		if f.live() {
			row["pageId"], row["pages"], row["sections"] = f.pageID, f.pages, f.sections
		}
	}
	data["files"] = files
	p.designStateLocked(data)
	waiting := 0
	for _, at := range p.awaiting {
		if time.Since(at) < 6*time.Second {
			waiting++
		}
	}
	data["waiting"] = waiting
	data["pluginWarning"] = p.pluginWarning
	data["groups"] = append([]string{}, p.Groups...)
	data["tasks"] = tasks
	data["remote"] = p.remote
	data["mcp"] = p.mcp
	data["problem"] = p.problem
	data["review"] = p.review
	data["boot"] = p.Boot
	data["notify"] = p.Notify
	data["theme"] = p.Theme
	data["ready"] = p.Ready
	return data
}
func (p *personal) action(route string, m M) error {
	if route == "/design" || route == "/storage" {
		return p.designAction(route, m)
	}
	a := p.a
	key := str(m, "key")
	switch route {
	case "/authorize":
		return p.authorize(m)
	case "/logout":
		return p.logout()
	case "/open":
		p.open("files")
		return nil
	case "/retry":
		select {
		case a.refresh <- struct{}{}:
		default:
		}
		return nil
	case "/quit":
		a.once.Do(func() { time.AfterFunc(300*time.Millisecond, func() { close(a.exit) }) })
		return nil
	case "/branches":
		_, e := p.cloud(key, "", "branches", M{})
		return e
	case "/check":
		_, e := p.cloud(key, "", "read", M{"depth": float64(1)})
		return e
	case "/finder", "/figma", "/visit", "/connect":
		args := []string{"-a", "Figma"}
		if route == "/finder" {
			args = []string{"-R", filepath.Join(a.folder, "manifest.json")}
		}
		if route == "/visit" || route == "/connect" {
			p.mu.Lock()
			f := p.Files[key]
			u := f.linkURL(str(m, "node"))
			if u != "" && route == "/connect" {
				f.Off = false
				f.Discovered = false
				f.cloudProblem = ""
				f.nextDiscovery = time.Time{}
				p.connectKey = key
				p.connectUntil = time.Now().Add(2 * time.Minute)
				if e := p.save(); e != nil {
					p.mu.Unlock()
					return e
				}
			}
			ok := f != nil && !f.Off
			p.mu.Unlock()
			if u == "" || !ok {
				return errors.New("文件不可访问，请确认链接与关联状态")
			}
			if route == "/visit" && m["play"] == true {
				node := strings.ReplaceAll(str(m, "node"), ":", "-")
				if node == "" {
					return errors.New("请选择原型起始画板")
				}
				u = strings.Replace(u, "/design/", "/proto/", 1) + "&starting-point-node-id=" + node
			}
			args = []string{"-a", "Figma", u}
		}
		if runtime.GOOS == "darwin" && exec.Command("/usr/bin/open", args...).Run() != nil {
			return errors.New("打开失败，请检查 Mac 上的 Figma 桌面应用是否可用")
		}
		return nil
	case "/upgrade":
		return p.migrate()
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	f := p.Files[key]
	group := strings.TrimSpace(str(m, "group"))
	if group != "" && route != "/group" {
		found := false
		for _, g := range p.Groups {
			if g == group {
				found = true
			}
		}
		if !found {
			return errors.New("请选择已有分组")
		}
	}
	switch route {
	case "/add":
		lines := strings.Fields(str(m, "links"))
		if len(lines) == 0 || len(lines) > 100 {
			return errors.New("每次请填写 1 到 100 条链接")
		}
		if err := p.addLinks(lines, group); err != nil {
			return err
		}
	case "/group":
		if group == "" || len([]rune(group)) > 24 {
			return errors.New("请输入 1 到 24 个字符")
		}
		for _, g := range p.Groups {
			if g == group {
				return errors.New("分组已存在")
			}
		}
		p.Groups = append(p.Groups, group)
	case "/star", "/move", "/disconnect", "/reconnect", "/remove", "/alias", "/adopt":
		if f == nil {
			return errors.New("文件已移除")
		}
		switch route {
		case "/alias":
			alias := strings.TrimSpace(str(m, "alias"))
			if _, ok := m["alias"].(string); !ok || len([]rune(alias)) > 72 || strings.IndexFunc(alias, unicode.IsControl) >= 0 {
				return errors.New("请输入不超过 72 个字符的单行别名")
			}
			f.Alias = alias
		case "/adopt":
			f.Updated = time.Now().Unix()
		case "/star":
			f.Star = !f.Star
		case "/move":
			f.Group = group
		case "/disconnect", "/remove":
			p.clearFile(f, route == "/remove")
		case "/reconnect":
			f.Off = false
			f.cloudProblem = ""
			f.nextDiscovery = time.Time{}
		}
		f.Discovered = false
	case "/ready":
		p.Ready = true
	case "/prefs":
		if b, ok := m["boot"].(bool); ok {
			if e := autoStart(a.exe, b); e != nil {
				return errors.New("无法更改登录项。请将应用移到应用程序文件夹后重试")
			}
			p.Boot = b
		}
		if n, ok := m["notify"].(bool); ok {
			p.Notify = n
		}
		if v := str(m, "theme"); v == "auto" || v == "dark" || v == "light" {
			p.Theme = v
		}
	case "/answer":
		if p.review == nil || !equal(str(p.review, "id"), str(m, "id")) {
			return errors.New("待确认操作已过期")
		}
		select {
		case p.approval <- str(m, "answer"):
			p.review = nil
		default:
			return errors.New("已处理")
		}
	case "/stop":
		if p.active == nil || p.active.ID != str(m, "id") {
			return errors.New("任务已结束")
		}
		p.cancel()
		p.active.Stage = "正在停止"
	default:
		return errors.New("无此操作")
	}
	return p.save()
}

// Migration is explicit, preserves the old files, and never edits an arbitrary plugin.
func (p *personal) migrate() error {
	old := filepath.Join(filepath.Dir(p.a.folder), "Plugin")
	backup := old + "-2.0-backup"
	var meta M
	b, e := os.ReadFile(filepath.Join(old, "manifest.json"))
	if e != nil || json.Unmarshal(b, &meta) != nil || str(meta, "id") != "1692308567015280701" || !strings.HasPrefix(str(meta, "name"), "Figma Link") {
		return errors.New("未找到原插件，请点击「定位插件」导入 3.1.0")
	}
	files := []string{"manifest.json", "ui.html", "code.js"}
	if str(meta, "name") == "Figma Link 3.0" || str(meta, "name") == "Figma Link 3.1.0" {
		return p.refreshMigrated()
	}
	if e = os.Mkdir(backup, 0700); e != nil {
		return errors.New("请保留旧备份，使用「定位插件」导入新版")
	}
	for _, file := range files {
		b, e = os.ReadFile(filepath.Join(old, file))
		if e != nil || putFile(filepath.Join(backup, file), b, 0600) != nil {
			return errors.New("未能备份，原插件未修改")
		}
	}
	for _, file := range files {
		b, e = os.ReadFile(filepath.Join(p.a.folder, file))
		if e != nil || putFile(filepath.Join(old, file), b, 0600) != nil {
			for _, n := range files {
				if v, err := os.ReadFile(filepath.Join(backup, n)); err == nil {
					putFile(filepath.Join(old, n), v, 0600)
				}
			}
			return errors.New("升级中断，请检查原插件备份")
		}
	}
	return nil
}
func autoStart(exe string, on bool) error {
	if runtime.GOOS != "darwin" {
		return nil
	}
	home, _ := os.UserHomeDir()
	folder := filepath.Join(home, "Library", "LaunchAgents")
	file := filepath.Join(folder, "com.figmalink.personal.plist")
	if !on {
		e := os.Remove(file)
		if isNew(e) {
			return nil
		}
		return e
	}
	if strings.Contains(exe, "/AppTranslocation/") {
		return errors.New("请将应用移入应用程序")
	}
	if e := os.MkdirAll(folder, 0700); e != nil {
		return e
	}
	return putFile(file, []byte(`<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key><string>com.figmalink.personal</string><key>ProgramArguments</key><array><string>`+html.EscapeString(exe)+`</string><string>personal</string><string>--background</string></array><key>RunAtLoad</key><true/></dict></plist>`), 0600)
}
func (p *personal) begin() {
	a := p.a
	for {
		why := a.configure()
		if why == "" {
			p.syncLoop()
			return
		}
		p.mu.Lock()
		p.problem = map[string]string{"device": "未找到这台 Mac 原有的设备授权，请使用首次配对的 Mac 账号。", "cert": "设备授权已过期。", "profile": "连接配置无效，请重新下载个人版。"}[why]
		p.mu.Unlock()
		if !a.wait(5 * time.Second) {
			return
		}
	}
}
func startPersonal() error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	background := len(os.Args) > 1 && os.Args[len(os.Args)-1] == "--background"
	lk, e := acquirePersonal(background)
	if e != nil || lk == nil {
		return e
	}
	defer lk.Close()
	resource := filepath.Join(filepath.Dir(filepath.Dir(exe)), "Resources")
	if runtime.GOOS != "darwin" {
		resource = os.Getenv("LINK_TEST_RESOURCES")
	}
	home, _ := os.UserHomeDir()
	a := &console{h: newHub(), exit: make(chan struct{}), refresh: make(chan struct{}, 1), exe: exe, mode: "desktop", folder: filepath.Join(home, "Library", "Application Support", "Figma Link", "Plugin3")}
	data, e := os.ReadFile(filepath.Join(resource, "profile.json"))
	if e != nil || json.Unmarshal(data, &a.cfg) != nil {
		return errors.New("缺少个人版设备配置")
	}
	p, e := readBook(a)
	if e != nil {
		return e
	}
	go p.watchReopen()
	if e = a.backupPlugin3(resource); e != nil {
		return e
	}
	if e = a.install(resource); e != nil {
		return e
	}
	if err := p.refreshMigrated(); err != nil {
		p.pluginWarning = "旧插件目录未能自动更新，请点击定位插件，重新导入新版 manifest.json。"
	}
	a.g.personal = p
	link, e := net.Listen("tcp4", personalHost)
	if e != nil {
		return errors.New("插件连接端口被占用，请关闭其他 Figma Link 实例")
	}
	defer link.Close()
	if p.Boot && autoStart(exe, true) != nil {
		p.Boot = false
	}
	if _, err := os.Stat(path("cloud-configured")); err == nil {
		vault(true, &p.account.grant)
	}
	go server(a.g).Serve(link)
	go p.begin()
	go p.branchLoop()
	return p.runDesktop(background)
}
