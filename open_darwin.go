package main

import (
	"errors"
	"runtime"

	"github.com/ebitengine/purego"
	"github.com/ebitengine/purego/objc"
)

func init() {
	runtime.LockOSThread()
}

type id = objc.ID
type sel = objc.SEL

func class(name string) id { return id(objc.GetClass(name)) }
func send(obj id, name string, args ...any) id {
	return obj.Send(objc.RegisterName(name), args...)
}
func truth(obj id, name string, args ...any) bool {
	return objc.Send[bool](obj, objc.RegisterName(name), args...)
}
func str(s string) id { return send(class("NSString"), "stringWithUTF8String:", s) }
func framework(name string) error {
	_, err := purego.Dlopen("/System/Library/Frameworks/"+name+".framework/"+name, purego.RTLD_GLOBAL|purego.RTLD_LAZY)
	return err
}

func alert(message string) {
	if framework("AppKit") != nil {
		return
	}
	app := send(class("NSApplication"), "sharedApplication")
	send(app, "activateIgnoringOtherApps:", true)
	box := send(class("NSAlert"), "new")
	send(box, "setMessageText:", str("四时"))
	send(box, "setInformativeText:", str(message))
	send(box, "runModal")
	send(box, "release")
}

func macMenu(app id) {
	bar := send(class("NSMenu"), "new")
	menu := func(title string) id {
		item := send(class("NSMenuItem"), "new")
		send(bar, "addItem:", item)
		m := send(send(class("NSMenu"), "alloc"), "initWithTitle:", str(title))
		send(item, "setSubmenu:", m)
		return m
	}
	add := func(m id, title, action, key string) {
		send(m, "addItemWithTitle:action:keyEquivalent:", str(title), objc.RegisterName(action), str(key))
	}
	main := menu("四时")
	add(main, "关于四时", "orderFrontStandardAboutPanel:", "")
	add(main, "隐藏四时", "hide:", "h")
	add(main, "退出四时", "terminate:", "q")
	edit := menu("编辑")
	add(edit, "撤销", "undo:", "z")
	add(edit, "重做", "redo:", "Z")
	add(edit, "剪切", "cut:", "x")
	add(edit, "复制", "copy:", "c")
	add(edit, "粘贴", "paste:", "v")
	add(edit, "全选", "selectAll:", "a")
	window := menu("窗口")
	add(window, "最小化", "performMiniaturize:", "m")
	add(window, "缩放", "performZoom:", "")
	add(window, "关闭窗口", "performClose:", "w")
	send(app, "setWindowsMenu:", window)
	send(app, "setMainMenu:", bar)
}

// WebKit supplies native completion blocks. The invoke field follows the
// 64-bit Apple Block ABI. objc.Block.Invoke only handles Go-created blocks.
type completion struct {
	isa             uintptr
	flags, reserved uint32
	invoke          uintptr
}

func (b *completion) reply(result id) {
	var invoke func(*completion, id)
	purego.RegisterFunc(&invoke, b.invoke)
	invoke(b, result)
}

func openPanel(_ id, _ sel, _ id, params, frame id, done *completion) {
	var urls id
	if truth(frame, "isMainFrame") {
		panel := send(class("NSOpenPanel"), "openPanel")
		send(panel, "setAllowsMultipleSelection:", truth(params, "allowsMultipleSelection"))
		if send(panel, "runModal") == 1 {
			urls = send(panel, "URLs")
		}
	}
	done.reply(urls)
}

// The page can suggest a filename and UTF-8 text. Only the user can choose
// a destination, including confirming replacement of an existing file.
func savePanel(_ id, _ sel, _ id, message id) {
	body := send(message, "body")
	if !truth(send(message, "frameInfo"), "isMainFrame") ||
		!truth(body, "isKindOfClass:", class("NSArray")) || send(body, "count") != 2 {
		return
	}
	name, text := send(body, "objectAtIndex:", 0), send(body, "objectAtIndex:", 1)
	if !truth(name, "isKindOfClass:", class("NSString")) || !truth(text, "isKindOfClass:", class("NSString")) {
		return
	}
	panel := send(class("NSSavePanel"), "savePanel")
	send(panel, "setNameFieldStringValue:", send(name, "lastPathComponent"))
	if send(panel, "runModal") == 1 {
		data := send(text, "dataUsingEncoding:", 4) // NSUTF8StringEncoding
		if !truth(data, "writeToURL:atomically:", send(panel, "URL"), true) {
			alert("导出失败，请检查保存位置及写入权限。")
		}
	}
}

func openDesktop(uri string, stop <-chan struct{}, shutdown func()) error {
	if err := framework("AppKit"); err != nil {
		return err
	}
	pool := send(class("NSAutoreleasePool"), "new")
	defer send(pool, "drain")
	app := send(class("NSApplication"), "sharedApplication")
	send(app, "setActivationPolicy:", 0)
	if err := framework("WebKit"); err != nil {
		return err
	}

	// Keep both the document and the save handler confined to our local UI.
	navigate := func(_ id, _ sel, _ id, action id, done *completion) {
		url := send(send(action, "request"), "URL")
		// The dashboard uses fragments for in-window navigation.
		target := send(url, "absoluteString")
		if truth(target, "isEqualToString:", str(uri)) || truth(target, "hasPrefix:", str(uri+"#")) {
			done.reply(1) // WKNavigationActionPolicyAllow
		} else {
			done.reply(0)
		}
	}
	delegateClass, err := objc.RegisterClass("SishiDelegate", objc.GetClass("NSObject"), nil, nil, []objc.MethodDef{
		{Cmd: objc.RegisterName("applicationShouldTerminateAfterLastWindowClosed:"), Fn: func(id, sel, id) bool { return true }},
		{Cmd: objc.RegisterName("applicationWillTerminate:"), Fn: func(id, sel, id) { shutdown() }},
		{Cmd: objc.RegisterName("webView:decidePolicyForNavigationAction:decisionHandler:"), Fn: navigate},
		{Cmd: objc.RegisterName("webViewWebContentProcessDidTerminate:"), Fn: func(_ id, _ sel, view id) { send(view, "reload") }},
		{Cmd: objc.RegisterName("webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:"), Fn: openPanel},
		{Cmd: objc.RegisterName("userContentController:didReceiveScriptMessage:"), Fn: savePanel},
	})
	if err != nil {
		return err
	}
	delegate := send(id(delegateClass), "new")
	send(app, "setDelegate:", delegate)
	macMenu(app)

	type rect struct{ X, Y, Width, Height float64 }
	frame := rect{0, 0, 1160, 780}
	window := send(send(class("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:", frame, 15, 2, false)
	send(window, "setTitle:", str("四时"))
	send(window, "center")
	send(window, "setFrameAutosaveName:", str("SishiMain"))
	config := send(class("WKWebViewConfiguration"), "new")
	send(send(config, "userContentController"), "addScriptMessageHandler:name:", delegate, str("sishiSave"))
	view := send(send(class("WKWebView"), "alloc"), "initWithFrame:configuration:", frame, config)
	if window == 0 || view == 0 {
		return errors.New("无法创建四时窗口")
	}
	send(view, "setUIDelegate:", delegate)
	send(view, "setNavigationDelegate:", delegate)
	send(window, "setContentView:", view)
	url := send(class("NSURL"), "URLWithString:", str(uri))
	send(view, "loadRequest:", send(class("NSURLRequest"), "requestWithURL:", url))
	send(window, "makeKeyAndOrderFront:", id(0))
	send(app, "activateIgnoringOtherApps:", true)
	go func() {
		<-stop
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		pool := send(class("NSAutoreleasePool"), "new")
		defer send(pool, "drain")
		send(app, "performSelectorOnMainThread:withObject:waitUntilDone:", objc.RegisterName("terminate:"), id(0), false)
	}()
	send(app, "run")
	return nil
}
