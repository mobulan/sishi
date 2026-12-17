//go:build !windows && !darwin

package main

import "os/exec"

func openDesktop(uri string, _ <-chan struct{}, _ func()) error {
	return exec.Command("xdg-open", uri).Start()
}
func alert(string) {}
