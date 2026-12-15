package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net"
	"os/exec"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

func socketDir() (string, error) { return "", nil }

func pipeName(id string) string {
	digest := sha256.Sum256([]byte(id))
	return fmt.Sprintf(`\\.\pipe\novadesk-xipu-%x`, digest[:16])
}

func listen(_ string, id string) (net.Listener, error) {
	if !uuid.MatchString(id) {
		return nil, errors.New("invalid profile")
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	// ListenPipe creates the first instance exclusively and rejects remote clients.
	name := pipeName(id)
	listener, err := winio.ListenPipe(name, &winio.PipeConfig{
		SecurityDescriptor: "D:P(A;;GA;;;" + user.User.Sid.String() + ")",
	})
	if err != nil {
		return nil, err
	}
	// Wine can accept a connection on go-winio's reserved first instance before Accept runs.
	// Disconnect it before publishing the address. A busy pipe requires no action.
	path, err := windows.UTF16PtrFromString(name)
	if err != nil {
		listener.Close()
		return nil, err
	}
	if probe, err := windows.CreateFile(path, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, windows.FILE_FLAG_OVERLAPPED|windows.SECURITY_SQOS_PRESENT|windows.SECURITY_IDENTIFICATION, 0); err == nil {
		windows.CloseHandle(probe)
	}
	return listener, nil
}

func prepareProcess() (func() error, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return nil, err
	}
	var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	_, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits)))
	if err == nil {
		err = windows.AssignProcessToJobObject(job, windows.CurrentProcess())
	}
	if err != nil {
		windows.CloseHandle(job)
	}
	// Keep this non-inheritable handle until process exit. Node and Chromium
	// inherit job membership at creation, even if sign-in is aborted immediately.
	return nil, err
}

func configureChild(child *exec.Cmd) func() { return func() {} }
func killChild(child *exec.Cmd)             { _ = child.Process.Kill() }
func uptime() (time.Duration, error)        { return windows.DurationSinceBoot(), nil }

var kernel32 = windows.NewLazySystemDLL("kernel32.dll")
var createTimer = kernel32.NewProc("CreateWaitableTimerW")
var setTimer = kernel32.NewProc("SetWaitableTimer")

func armLifetime(ctx context.Context, _ int, limit sessionLimit, stop context.CancelCauseFunc) error {
	// A positive absolute FILETIME expires during suspend. Relative Windows
	// wait timeouts can pause for the entire sleep interval.
	timer, _, err := createTimer.Call(0, 0, 0)
	if timer == 0 {
		return err
	}
	handle := windows.Handle(timer)
	due := windows.NsecToFiletime(limit.wall.UnixNano())
	ok, _, err := setTimer.Call(timer, uintptr(unsafe.Pointer(&due)), 0, 0, 0, 0)
	if ok == 0 {
		windows.CloseHandle(handle)
		return err
	}
	go func() {
		defer windows.CloseHandle(handle)
		// A wall-clock correction can postpone an absolute timer. Recheck
		// suspend-inclusive boot time on wake and while the clock catches up.
		for ctx.Err() == nil {
			remaining := limit.boot - windows.DurationSinceBoot()
			if remaining <= 0 {
				stop(errExpired)
				return
			}
			ms := (min(remaining, time.Second) + time.Millisecond - 1) / time.Millisecond
			result, err := windows.WaitForSingleObject(handle, uint32(ms))
			if err != nil {
				stop(err)
				return
			}
			if result == windows.WAIT_OBJECT_0 {
				stop(errExpired)
				return
			}
		}
	}()
	return nil
}
