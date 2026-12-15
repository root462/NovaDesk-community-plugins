//go:build darwin || linux

package main

import (
	"errors"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

func socketDir() (string, error) {
	cache, err := os.UserCacheDir()
	// XDG ignores relative paths. Match the plugin transport's home fallback.
	if xdg := os.Getenv("XDG_CACHE_HOME"); runtime.GOOS == "linux" && xdg != "" && !filepath.IsAbs(xdg) {
		var home string
		home, err = os.UserHomeDir()
		cache = filepath.Join(home, ".cache")
	}
	if err != nil {
		return "", err
	}
	if !filepath.IsAbs(cache) {
		return "", errors.New("the user cache directory must be absolute")
	}
	return filepath.Join(cache, "XIPU-NovaDesk"), nil
}

func killChild(child *exec.Cmd) {
	_ = syscall.Kill(-child.Process.Pid, syscall.SIGKILL)
}

func uptime() (time.Duration, error) {
	var now unix.Timespec
	err := unix.ClockGettime(continuousClock, &now)
	return time.Duration(now.Nano()), err
}

func listen(dir, id string) (net.Listener, error) {
	if !uuid.MatchString(id) || !filepath.IsAbs(dir) {
		return nil, errors.New("invalid profile or socket directory")
	}
	path := filepath.Join(dir, id+".sock")
	// Match sessionSocket when the cache path cannot fit in sockaddr_un.
	if len(path) >= len(syscall.RawSockaddrUnix{}.Path) {
		dir = filepath.Join("/tmp", "novadesk-xipu-"+strconv.Itoa(os.Geteuid()))
		path = filepath.Join(dir, id+".sock")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	info, err := os.Lstat(dir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() || info.Mode().Perm() != 0700 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errors.New("the socket directory must be owned by this user with permissions 0700")
	}
	ln, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return nil, errors.New("could not bind the profile socket")
	}
	if err := os.Chmod(path, 0600); err != nil {
		ln.Close()
		return nil, errors.New("could not secure the profile socket")
	}
	return ln, nil
}
