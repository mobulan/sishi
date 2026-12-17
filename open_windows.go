package main

import (
	"errors"
	"syscall"
	"unsafe"
)

func wide(s string) *uint16 { v, _ := syscall.UTF16PtrFromString(s); return v }
func openDesktop(uri string, _ <-chan struct{}, _ func()) error {
	open := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	rc, _, _ := open.Call(0, 0, uintptr(unsafe.Pointer(wide(uri))), 0, 0, 1)
	if rc <= 32 {
		return errors.New("无法打开默认浏览器")
	}
	return nil
}
func alert(s string) {
	_, _, _ = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(wide(s))), uintptr(unsafe.Pointer(wide("四时 · 永久投资组合"))), 0x30)
}
