//go:build darwin && (arm64 || amd64)

// Package cocoa contains the minimal calls needed to own the UI on the macOS
// main thread. Objective-C callbacks only enqueue events; they never call Go
// from a foreign stack. Calls are made on the system stack via Darwin's ABI.
package cocoa

import (
	"errors"
	"math"
	"runtime"
	"unsafe"
)

//go:cgo_import_dynamic fl_objc_getClass objc_getClass "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_sel_registerName sel_registerName "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_objc_msgSend objc_msgSend "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_allocate objc_allocateClassPair "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_register objc_registerClassPair "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_addMethod class_addMethod "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_getProtocol objc_getProtocol "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_addProtocol class_addProtocol "/usr/lib/libobjc.A.dylib"
//go:cgo_import_dynamic fl_dlopen dlopen "/usr/lib/libSystem.B.dylib"

//go:linkname systemCall syscall.syscall6
//go:uintptrescapes
func systemCall(fn, a, b, c, d, e, f uintptr) (uintptr, uintptr, uintptr)

type Object uintptr
type functions struct {
	class, sel, msg, allocate, register, add, getProtocol, addProtocol, dlopen uintptr
	rect, doubles, menu, script                                                uintptr
}

func entrypoints(p *functions)

var fn functions

func init() { entrypoints(&fn) }

var selectors = make(map[string]uintptr)
var menuSignal, messageQueue, addObject uintptr

func call(f uintptr, args ...uintptr) uintptr {
	var a [6]uintptr
	if len(args) > 6 {
		panic("unsupported argument count")
	}
	copy(a[:], args)
	x, _, _ := systemCall(f, a[0], a[1], a[2], a[3], a[4], a[5])
	return x
}

// Keep a stable, NUL-terminated allocation for the complete native call.
func withCString(s string, f func(uintptr) uintptr) uintptr {
	b := append([]byte(s), 0)
	var pin runtime.Pinner
	pin.Pin(&b[0])
	defer pin.Unpin()
	return f(uintptr(unsafe.Pointer(&b[0])))
}
func named(fn uintptr, s string) uintptr {
	return withCString(s, func(ptr uintptr) uintptr { return call(fn, ptr) })
}
func Sel(name string) uintptr {
	if name == "" {
		return 0
	}
	if s := selectors[name]; s != 0 {
		return s
	}
	s := named(fn.sel, name)
	selectors[name] = s
	return s
}
func Class(name string) Object { return Object(named(fn.class, name)) }
func (obj Object) Send(s string, args ...uintptr) Object {
	return Object(call(fn.msg, append([]uintptr{uintptr(obj), Sel(s)}, args...)...))
}
func (obj Object) U() uintptr { return uintptr(obj) }
func (obj Object) Rect(s string, args ...uintptr) Object {
	return Object(call(fn.rect, append([]uintptr{uintptr(obj), Sel(s)}, args...)...))
}
func (obj Object) Double(s string, a, b float64) Object {
	return Object(call(fn.doubles, uintptr(obj), Sel(s), uintptr(math.Float64bits(a)), uintptr(math.Float64bits(b))))
}
func String(s string) uintptr {
	return withCString(s, func(p uintptr) uintptr { return Class("NSString").Send("stringWithUTF8String:", p).U() })
}

func (obj Object) Text() string {
	const utf8 = 4
	n := obj.Send("lengthOfBytesUsingEncoding:", utf8).U()
	if n == 0 || n > 65536 {
		return ""
	}
	dest := make([]byte, n+1)
	var pin runtime.Pinner
	pin.Pin(&dest[0])
	defer pin.Unpin()
	if obj.Send("getCString:maxLength:encoding:", uintptr(unsafe.Pointer(&dest[0])), n+1, utf8).U()&255 == 0 {
		return ""
	}
	return string(dest[:n])
}
func Load() error {
	for _, lib := range []string{"AppKit", "WebKit"} {
		path := "/System/Library/Frameworks/" + lib + ".framework/" + lib
		ok := withCString(path, func(p uintptr) uintptr { return call(fn.dlopen, p, 2) })
		if ok == 0 {
			return errors.New("无法加载系统框架 " + lib)
		}
	}
	return nil
}
func New(name string) Object { return Class(name).Send("new") }
func Delegate(actions map[string]string) (Object, error) {
	base := Class("NSObject")
	class := withCString("FLDesktopController", func(p uintptr) uintptr { return call(fn.allocate, base.U(), p, 0) })
	if class == 0 {
		return 0, errors.New("无法创建窗口控制器")
	}
	for _, p := range []string{"NSApplicationDelegate", "WKScriptMessageHandler", "WKNavigationDelegate", "NSUserNotificationCenterDelegate"} {
		if proto := named(fn.getProtocol, p); proto != 0 {
			call(fn.addProtocol, class, proto)
		}
	}
	register := func(key, signature string, imp uintptr) bool {
		selector := Sel(key)
		return withCString(signature, func(p uintptr) uintptr { return call(fn.add, class, selector, imp, p) })&255 != 0
	}
	for k, signature := range actions {
		if !register(k, signature, fn.menu) {
			return 0, errors.New("无法创建窗口菜单")
		}
	}
	if !register("userContentController:didReceiveScriptMessage:", "v@:@@", fn.script) {
		return 0, errors.New("无法创建本地消息通道")
	}
	messageQueue = New("NSMutableArray").U()
	addObject = Sel("addObject:")
	call(fn.register, class)
	return Object(class).Send("new"), nil
}
func Action() uintptr {
	s := menuSignal
	menuSignal = 0
	return s
}
func Receive() Object {
	q := Object(messageQueue)
	if q.Send("count") == 0 {
		return 0
	}
	m := q.Send("firstObject").Send("retain").Send("autorelease")
	q.Send("removeObjectAtIndex:", 0)
	return m
}
