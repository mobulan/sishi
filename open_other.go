//go:build !windows

package main

import (
	"os/exec"
	"runtime"
)

func openBrowser(uri string) error {
	tool := "xdg-open"
	if runtime.GOOS == "darwin" {
		tool = "open"
	}
	return exec.Command(tool, uri).Start()
}
func alert(string) {}
