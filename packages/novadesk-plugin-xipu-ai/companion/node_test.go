//go:build linux || windows

package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestNodeCommand(t *testing.T) {
	root := t.TempDir()
	bin := filepath.Join(root, ".build", "bin")
	if err := os.MkdirAll(bin, 0700); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(bin, "companion")
	check := func(node string) {
		t.Helper()
		if got := workerCommand(exe); !slices.Equal(got, []string{node, filepath.Join(root, "browser", "chromium.mjs")}) {
			t.Fatal(got)
		}
	}
	t.Setenv("NOVADESK_XIPU_NODE", "")
	check("node")
	file := filepath.Join(bin, "node-path.txt")
	if err := os.WriteFile(file, []byte(filepath.Join(bin, "missing")+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	check("node")
	saved, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(saved+"\r\n"), 0600); err != nil {
		t.Fatal(err)
	}
	check(saved)
	override := filepath.Join(root, "explicit node")
	t.Setenv("NOVADESK_XIPU_NODE", override)
	check(override)
}

func TestMissingNode(t *testing.T) {
	dir := t.TempDir()
	missing := filepath.Join(dir, "absent-runtime")
	output, err := os.CreateTemp(dir, "result")
	if err != nil {
		t.Fatal(err)
	}
	defer output.Close()
	err = run(t.Context(), []string{missing, "fixture.mjs"}, dir, profile, "v3", output, maxLifetime)
	if err == nil || !strings.Contains(err.Error(), "NOVADESK_XIPU_NODE") || strings.Contains(err.Error(), missing) {
		t.Fatal("missing Node diagnostic")
	}
}
