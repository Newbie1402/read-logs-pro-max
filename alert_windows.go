package main

import (
	"syscall"
	"unsafe"
)

// alert hiện hộp thoại lỗi: bản Windows không có console nên log ra stderr không ai thấy.
func alert(msg string) {
	text, _ := syscall.UTF16PtrFromString(msg)
	title, _ := syscall.UTF16PtrFromString("Log Viewer")
	const iconError = 0x10
	syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), iconError)
}
