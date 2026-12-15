package main

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

const continuousClock = unix.CLOCK_BOOTTIME

func prepareProcess() (func() error, error) {
	// This companion serves one session. Chromium starts its own process group.
	if err := unix.Prctl(unix.PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "novadesk-xipu-")
	if err != nil {
		return nil, err
	}
	if err := os.Setenv("TMPDIR", dir); err != nil {
		os.Remove(dir)
		return nil, err
	}
	return func() error {
		return errors.Join(reapDescendants(), os.RemoveAll(dir))
	}, nil
}

// The worker has been waited for. Its surviving descendants are reparented
// here, including the children of each adopted process as it exits.
func reapDescendants() error {
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		pid, err := unix.Wait4(-1, nil, unix.WNOHANG, nil)
		switch {
		case errors.Is(err, unix.ECHILD):
			return nil
		case errors.Is(err, unix.EINTR), pid > 0:
			continue
		case err != nil:
			return err
		}
		processes, err := os.ReadDir("/proc")
		if err != nil {
			return err
		}
		for _, process := range processes {
			pid, err := strconv.Atoi(process.Name())
			if err != nil || pid <= 0 {
				continue
			}
			// The kernel accepts only our own children. A live child's PID
			// cannot be reused until this single waiter reaps it.
			waited, err := unix.Wait4(pid, nil, unix.WNOHANG, nil)
			if errors.Is(err, unix.ECHILD) || errors.Is(err, unix.EINTR) || waited > 0 {
				continue
			}
			if err != nil {
				return err
			}
			if err := unix.Kill(pid, unix.SIGKILL); err != nil && !errors.Is(err, unix.ESRCH) {
				return err
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	return errors.New("timed out waiting for browser descendants to exit")
}

func configureChild(child *exec.Cmd) func() {
	// Linux sends Pdeathsig when the thread that spawned the child exits.
	runtime.LockOSThread()
	child.SysProcAttr = &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGTERM}
	return runtime.UnlockOSThread
}

func armLifetime(ctx context.Context, _ int, limit sessionLimit, stop context.CancelCauseFunc) error {
	fd, err := unix.TimerfdCreate(continuousClock, unix.TFD_CLOEXEC|unix.TFD_NONBLOCK)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(fd), "session timer")
	timer := unix.ItimerSpec{Value: unix.NsecToTimespec(int64(limit.boot))}
	if err := unix.TimerfdSettime(fd, unix.TFD_TIMER_ABSTIME, &timer, nil); err != nil {
		f.Close()
		return err
	}
	cancel := context.AfterFunc(ctx, func() { f.Close() })
	go func() {
		defer f.Close()
		defer cancel()
		var ticks [8]byte
		if _, err := io.ReadFull(f, ticks[:]); err != nil {
			stop(err)
		} else {
			stop(errExpired)
		}
	}()
	return nil
}
