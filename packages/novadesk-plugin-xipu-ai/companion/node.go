//go:build linux || windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func workerCommand(exe string) []string {
	bin := filepath.Dir(exe)
	script := filepath.Join(filepath.Dir(filepath.Dir(bin)), "browser", "chromium.mjs")
	node := os.Getenv("NOVADESK_XIPU_NODE")
	if node == "" {
		node = "node"
		if data, err := os.ReadFile(filepath.Join(bin, "node-path.txt")); err == nil {
			saved := strings.TrimRight(string(data), "\r\n")
			if filepath.IsAbs(saved) {
				if path, err := exec.LookPath(saved); err == nil {
					node = path
				}
			}
		}
	}
	return []string{node, script}
}
