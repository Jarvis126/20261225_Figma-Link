//go:build darwin

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"runtime"
	"time"

	"figmalink/internal/cocoa"
)

// AppKit and all WebKit objects belong to the initial OS thread.
func init() { runtime.LockOSThread() }

type desktopWindow struct {
	app, win, view, delegate, status, label, center cocoa.Object
	menu                                            map[uintptr]string
	p                                               *personal
	ticket, queued, previous                        string
	requests                                        chan windowRequest
	replies                                         chan windowReply
	ready                                           bool
	loaded                                          time.Time
	failures                                        int
}

func startupError(err error) {
	if cocoa.Load() != nil {
		return
	}
	pool := cocoa.New("NSAutoreleasePool")
	defer pool.Send("drain")
	app := cocoa.Class("NSApplication").Send("sharedApplication")
	app.Send("setActivationPolicy:", 0)
	app.Send("activateIgnoringOtherApps:", 1)
	alert := cocoa.New("NSAlert")
	alert.Send("setMessageText:", cocoa.String("Figma Link 3.1.0 未能启动"))
	alert.Send("setInformativeText:", cocoa.String(err.Error()))
	alert.Send("addButtonWithTitle:", cocoa.String("知道了"))
	alert.Send("runModal")
}

func (d *desktopWindow) setup() error {
	d.app = cocoa.Class("NSApplication").Send("sharedApplication")
	d.app.Send("setActivationPolicy:", 0)
	actions := map[string]string{}
	d.menu = make(map[uintptr]string)
	bind := func(sel, action, signature string) {
		actions[sel] = signature
		d.menu[cocoa.Sel(sel)] = action
	}
	for _, target := range []string{"files", "add", "tasks", "connect", "settings", "quit", "reopen", "reload"} {
		bind("fl"+target+":", target, "v@:@")
	}
	signature := "B@:@B"
	if runtime.GOARCH == "amd64" {
		signature = "c@:@c"
	}
	bind("applicationShouldHandleReopen:hasVisibleWindows:", "reopen", signature)
	bind("webViewWebContentProcessDidTerminate:", "reload", "v@:@")
	bind("userNotificationCenter:didActivateNotification:", "result", "v@:@@")
	var err error
	d.delegate, err = cocoa.Delegate(actions)
	if err != nil {
		return err
	}
	d.app.Send("setDelegate:", d.delegate.U())
	d.win = cocoa.Class("NSWindow").Send("alloc").Rect("initWithContentRect:styleMask:backing:defer:", 15, 2, 0)
	if d.win == 0 {
		return errors.New("未能创建 Mac 主窗口。请退出后重新打开 Figma Link。")
	}
	d.win.Send("setReleasedWhenClosed:", 0)
	d.win.Send("setTitle:", cocoa.String("Figma Link"))
	d.win.Double("setContentMinSize:", 700, 510)
	d.win.Send("center")
	conf := cocoa.New("WKWebViewConfiguration")
	conf.Send("setWebsiteDataStore:", cocoa.Class("WKWebsiteDataStore").Send("nonPersistentDataStore").U())
	conf.Send("userContentController").Send("addScriptMessageHandler:name:", d.delegate.U(), cocoa.String("figmaLink"))
	d.view = cocoa.Class("WKWebView").Send("alloc").Rect("initWithFrame:configuration:", conf.U())
	if d.view == 0 {
		return errors.New("未能载入内置界面。请检查 macOS 系统 WebKit 是否可用。")
	}
	d.view.Send("setNavigationDelegate:", d.delegate.U())
	d.view.Send("setAutoresizingMask:", 18)
	d.win.Send("setContentView:", d.view.U())
	d.installMenus()
	d.center = cocoa.Class("NSUserNotificationCenter").Send("defaultUserNotificationCenter")
	if d.center != 0 {
		d.center.Send("setDelegate:", d.delegate.U())
	}
	d.app.Send("finishLaunching")
	return d.load()
}

func (d *desktopWindow) installMenus() {
	submenu := func(menu cocoa.Object, title, selector, key string, target cocoa.Object) cocoa.Object {
		row := cocoa.Class("NSMenuItem").Send("alloc").Send("initWithTitle:action:keyEquivalent:", cocoa.String(title), cocoa.Sel(selector), cocoa.String(key))
		if target != 0 {
			row.Send("setTarget:", target.U())
		}
		menu.Send("addItem:", row.U())
		row.Send("release")
		return row
	}
	sep := func(menu cocoa.Object) { menu.Send("addItem:", cocoa.Class("NSMenuItem").Send("separatorItem").U()) }
	bar := cocoa.New("NSMenu")
	section := func(title string) cocoa.Object {
		row := submenu(bar, title, "", "", 0)
		menu := cocoa.Class("NSMenu").Send("alloc").Send("initWithTitle:", cocoa.String(title))
		row.Send("setSubmenu:", menu.U())
		return menu
	}
	main := section("Figma Link")
	submenu(main, "关于 Figma Link", "orderFrontStandardAboutPanel:", "", d.app)
	sep(main)
	submenu(main, "偏好设置…", "flsettings:", ",", d.delegate)
	submenu(main, "隐藏 Figma Link", "hide:", "h", d.app)
	sep(main)
	submenu(main, "退出 Figma Link", "flquit:", "q", d.delegate)
	file := section("文件")
	submenu(file, "添加文件…", "fladd:", "n", d.delegate)
	submenu(file, "关闭窗口", "performClose:", "w", d.win)
	edit := section("编辑")
	for _, r := range [][3]string{{"撤销", "undo:", "z"}, {"剪切", "cut:", "x"}, {"复制", "copy:", "c"}, {"粘贴", "paste:", "v"}, {"全选", "selectAll:", "a"}} {
		submenu(edit, r[0], r[1], r[2], 0)
	}
	window := section("窗口")
	submenu(window, "显示主窗口", "flreopen:", "", d.delegate)
	submenu(window, "最小化", "performMiniaturize:", "m", d.win)
	submenu(window, "重新加载界面", "flreload:", "r", d.delegate)
	d.app.Send("setMainMenu:", bar.U())
	d.status = cocoa.Class("NSStatusBar").Send("systemStatusBar").Double("statusItemWithLength:", -1, 0).Send("retain")
	button := d.status.Send("button")
	path := cocoa.Class("NSBundle").Send("mainBundle").Send("pathForResource:ofType:", cocoa.String("LinkStatus"), cocoa.String("png"))
	icon := cocoa.Class("NSImage").Send("alloc").Send("initWithContentsOfFile:", path.U())
	if icon != 0 {
		icon.Double("setSize:", 18, 18)
		button.Send("setImage:", icon.U())
		icon.Send("release")
	} else {
		button.Send("setTitle:", cocoa.String("FL"))
	}
	d.status.Send("button").Send("setToolTip:", cocoa.String("Figma Link"))
	menu := cocoa.New("NSMenu")
	d.label = submenu(menu, "Figma Link", "", "", 0)
	d.label.Send("setEnabled:", 0)
	sep(menu)
	for _, v := range [][2]string{{"我的文件", "files"}, {"添加文件…", "add"}, {"任务中心", "tasks"}, {"连接管理", "connect"}, {"偏好设置…", "settings"}} {
		submenu(menu, v[0], "fl"+v[1]+":", "", d.delegate)
	}
	sep(menu)
	submenu(menu, "退出 Figma Link", "flquit:", "", d.delegate)
	d.status.Send("setMenu:", menu.U())
}
func (d *desktopWindow) load() error {
	d.ready = false
	d.loaded = time.Now()
	d.ticket = random(24)
	if d.view.Send("loadHTMLString:baseURL:", cocoa.String(windowHTML(d.ticket)), 0) == 0 {
		return errors.New("应用内的管理界面未能加载，请检查应用文件是否完整。")
	}
	return nil
}
func (d *desktopWindow) eval(js string) {
	d.view.Send("evaluateJavaScript:completionHandler:", cocoa.String(js), 0)
}
func (d *desktopWindow) show(action string) {
	d.app.Send("activateIgnoringOtherApps:", 1)
	if d.win.Send("isMiniaturized").U()&255 != 0 {
		d.win.Send("deminiaturize:", 0)
	}
	d.win.Send("makeKeyAndOrderFront:", 0)
	if action == "" || action == "reopen" {
		return
	}
	if !d.ready {
		d.queued = action
		return
	}
	data, _ := json.Marshal(action)
	d.eval("window.goNative && window.goNative(" + string(data) + ")")
}
func (d *desktopWindow) notify(text string) {
	if d.center != 0 {
		n := cocoa.New("NSUserNotification")
		n.Send("setTitle:", cocoa.String("Figma Link"))
		n.Send("setInformativeText:", cocoa.String(text))
		n.Send("setActionButtonTitle:", cocoa.String("查看任务"))
		d.center.Send("deliverNotification:", n.U())
		n.Send("release")
	} else {
		d.status.Send("button").Send("setTitle:", cocoa.String(" •"))
	}
}
func (d *desktopWindow) updateStatus() {
	p := d.p
	p.mu.Lock()
	name, count := "正在恢复连接", 0
	if p.remote {
		name = "开发机已连接"
	}
	if p.mcp {
		name = "Codex 在线"
	}
	for _, f := range p.Files {
		if f.live() {
			count++
		}
	}
	pending := 0
	for _, job := range p.Designs {
		if job.State == "pending" || job.State == "error" {
			pending++
		}
	}
	p.mu.Unlock()
	s := fmt.Sprintf("%s · %d 个本地连接", name, count)
	if pending > 0 {
		s += fmt.Sprintf(" · %d 个待处理", pending)
	}
	if s != d.previous {
		d.previous = s
		d.label.Send("setTitle:", cocoa.String(s))
	}
}
func (d *desktopWindow) dispatch() {
	for i := 0; i < 32; i++ {
		item := cocoa.Receive()
		if item == 0 {
			break
		}
		frame := item.Send("frameInfo")
		if frame.Send("isMainFrame").U()&255 == 0 || item.Send("webView") != d.view {
			continue
		}
		url := frame.Send("request").Send("URL").Send("absoluteString").Text()
		if url != "" && url != "about:blank" {
			continue
		}
		body := item.Send("body")
		if body.Send("isKindOfClass:", cocoa.Class("NSString").U()).U()&255 == 0 {
			continue
		}
		req, err := decodeWindowRequest([]byte(body.Text()), d.ticket)
		if err != nil {
			continue
		}
		select {
		case d.requests <- req:
		default:
			d.eval(fmt.Sprintf("window.flReceive(%d,null,'助手正在处理其他请求，请稍后再试。')", req.ID))
		}
	}
}
func (d *desktopWindow) worker() {
	for {
		select {
		case <-d.p.a.exit:
			return
		case r := <-d.requests:
			if r.Route == "targets" {
				// Awaiting a large page must not block stop, disconnect or state refreshes.
				go func(req windowRequest) {
					reply := d.p.handleWindowRequest(req)
					select {
					case d.replies <- reply:
					case <-d.p.a.exit:
					}
				}(r)
				continue
			}
			reply := d.p.handleWindowRequest(r)
			select {
			case d.replies <- reply:
			case <-d.p.a.exit:
				return
			}
		}
	}
}
func (d *desktopWindow) step() error {
	if action := d.menu[cocoa.Action()]; action != "" {
		if action == "reload" {
			return d.load()
		}
		d.show(action)
	}
	d.dispatch()
	select {
	case page := <-d.p.show:
		d.show(page)
	case text := <-d.p.alert:
		d.notify(text)
	case reply := <-d.replies:
		if reply.ticket == d.ticket {
			d.eval(reply.script)
			d.ready = true
			d.failures = 0
			if d.queued != "" {
				d.show(d.queued)
				d.queued = ""
			}
		}
	default:
	}
	if !d.ready && d.win.Send("isVisible").U()&255 == 0 {
		d.loaded = time.Now()
	}
	if !d.ready && time.Since(d.loaded) > 12*time.Second {
		d.failures++
		if d.failures == 1 {
			return d.load()
		}
		return errors.New("独立窗口已启动，但内置界面未响应。请重新打开应用。如果问题持续，请反馈此提示。")
	}
	return nil
}
func (p *personal) runDesktop(background bool) error {
	if err := cocoa.Load(); err != nil {
		return err
	}
	pool := cocoa.New("NSAutoreleasePool")
	defer pool.Send("drain")
	d := &desktopWindow{p: p, requests: make(chan windowRequest, 32), replies: make(chan windowReply, 32)}
	if err := d.setup(); err != nil {
		return err
	}
	if !background {
		d.show("reopen")
	}
	go d.worker()
	mode := cocoa.String("kCFRunLoopDefaultMode")
	date := cocoa.Class("NSDate")
	last := time.Time{}
	for {
		select {
		case <-p.a.exit:
			return nil
		default:
		}
		iter := cocoa.New("NSAutoreleasePool")
		delay := 0.035
		if d.win.Send("isVisible").U()&255 == 0 {
			delay = 0.15
		}
		until := date.Double("dateWithTimeIntervalSinceNow:", delay, 0)
		ev := d.app.Send("nextEventMatchingMask:untilDate:inMode:dequeue:", ^uintptr(0), until.U(), mode, 1)
		if ev != 0 {
			d.app.Send("sendEvent:", ev.U())
		}
		if time.Since(last) > 2*time.Second {
			d.updateStatus()
			last = time.Now()
		}
		err := d.step()
		d.app.Send("updateWindows")
		iter.Send("drain")
		if err != nil {
			return err
		}
	}
}
