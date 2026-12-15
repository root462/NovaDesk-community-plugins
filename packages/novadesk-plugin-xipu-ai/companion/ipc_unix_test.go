//go:build darwin || linux

package main

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

func dial(ctx context.Context, dir string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "unix", filepath.Join(dir, profile+".sock"))
}

func checkEndpoint(t *testing.T, dir string) {
	t.Helper()
	socket := filepath.Join(dir, profile+".sock")
	for path, mode := range map[string]os.FileMode{dir: 0700, socket: os.ModeSocket | 0600} {
		info, err := os.Lstat(path)
		if err != nil || info.Mode()&(os.ModeSocket|0777) != mode {
			t.Fatalf("unexpected permissions on %s: %v, %v", path, info, err)
		}
	}
}

func checkRemoved(t *testing.T, dir string) {
	t.Helper()
	if _, err := os.Lstat(filepath.Join(dir, profile+".sock")); !os.IsNotExist(err) {
		t.Errorf("socket remains: %v", err)
	}
}

func processGone(pid int) bool { return syscall.Kill(pid, 0) == syscall.ESRCH }

func TestSocketRefusesUnsafePaths(t *testing.T) {
	base := tempDir(t)
	path := filepath.Join(base, "linked")
	if err := os.Symlink(base, path); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ dir, id string }{
		{path, profile}, {base, strings.ToUpper(profile)}, {base, "../" + profile}, {strings.Repeat("a", 103), profile},
	} {
		if ln, err := listen(tc.dir, tc.id); err == nil {
			ln.Close()
			t.Fatal("accepted unsafe socket path")
		}
	}
	if err := os.Chmod(base, 0755); err != nil {
		t.Fatal(err)
	}
	if ln, err := listen(base, profile); err == nil {
		ln.Close()
		t.Fatal("accepted public directory")
	}
	if err := os.Chmod(base, 0700); err != nil {
		t.Fatal(err)
	}
	socket := filepath.Join(base, profile+".sock")
	if err := os.WriteFile(socket, []byte("existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if ln, err := listen(base, profile); err == nil {
		ln.Close()
		t.Fatal("replaced existing file")
	}
	if b, err := os.ReadFile(socket); err != nil || string(b) != "existing" {
		t.Fatal("lost existing file")
	}
}
