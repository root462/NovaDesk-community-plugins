package main

import (
	"context"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

const continuousClock = unix.CLOCK_MONOTONIC_RAW

func prepareProcess() (func() error, error) { return nil, nil }

func workerCommand(exe string) []string {
	return []string{filepath.Join(filepath.Dir(exe), "Catalog")}
}

func configureChild(child *exec.Cmd) func() {
	child.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return func() {}
}

// Go timers pause during macOS system sleep. A continuous kernel timer expires
// on wake even if the authenticated WebKit process has no requests in flight.
func armLifetime(_ context.Context, pid int, limit sessionLimit, stop context.CancelCauseFunc) error {
	now, err := uptime()
	if err != nil {
		return err
	}
	queue, err := syscall.Kqueue()
	if err != nil {
		return err
	}
	const noteMachContinuousTime = 0x80 // sys/event.h: NOTE_MACH_CONTINUOUS_TIME
	changes := []syscall.Kevent_t{
		{Ident: 1, Filter: syscall.EVFILT_TIMER, Flags: syscall.EV_ADD | syscall.EV_ONESHOT, Fflags: syscall.NOTE_NSECONDS | noteMachContinuousTime, Data: int64(max(time.Nanosecond, limit.boot-now))},
		{Ident: uint64(pid), Filter: syscall.EVFILT_PROC, Flags: syscall.EV_ADD | syscall.EV_ONESHOT, Fflags: syscall.NOTE_EXIT},
	}
	if _, err := syscall.Kevent(queue, changes, nil, nil); err != nil {
		syscall.Close(queue)
		return err
	}
	go func() {
		defer syscall.Close(queue)
		var event [1]syscall.Kevent_t
		for {
			_, err := syscall.Kevent(queue, nil, event[:], nil)
			if err == syscall.EINTR {
				continue
			}
			if err != nil {
				stop(err)
			} else if event[0].Filter == syscall.EVFILT_TIMER {
				stop(errExpired)
			}
			// On child exit the stdout reader drains the remaining events.
			return
		}
	}()
	return nil
}
