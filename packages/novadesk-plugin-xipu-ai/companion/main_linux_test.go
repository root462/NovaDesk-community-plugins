package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCacheLocation(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Fatal(err)
	}
	cache := t.TempDir()
	for xdg, want := range map[string]string{"": filepath.Join(home, ".cache"), "relative": filepath.Join(home, ".cache"), cache: cache} {
		t.Setenv("XDG_CACHE_HOME", xdg)
		got, err := socketDir()
		if err != nil || got != filepath.Join(want, "XIPU-NovaDesk") {
			t.Fatalf("unexpected cache location: %q %v", got, err)
		}
	}
}
