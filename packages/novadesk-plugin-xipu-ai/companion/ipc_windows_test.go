package main

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"
	"unsafe"

	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
)

func dial(ctx context.Context, _ string) (net.Conn, error) {
	return winio.DialPipeContext(ctx, pipeName(profile))
}

func checkRemoved(t *testing.T, dir string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if conn, err := dial(ctx, dir); err == nil {
		conn.Close()
		t.Error("retired pipe accepted a connection")
	}
}

func processGone(pid int) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		return errors.Is(err, windows.ERROR_INVALID_PARAMETER)
	}
	defer windows.CloseHandle(h)
	status, err := windows.WaitForSingleObject(h, 0)
	return err == nil && status == windows.WAIT_OBJECT_0
}

func checkEndpoint(t *testing.T, dir string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	conn, err := dial(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	handle := windows.Handle(conn.(interface{ Fd() uintptr }).Fd())
	sd, err := windows.GetSecurityInfo(handle, windows.SE_KERNEL_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	control, _, err := sd.Control()
	if err != nil || control&windows.SE_DACL_PROTECTED == 0 {
		t.Fatal("unprotected pipe ACL", err)
	}
	acl, _, err := sd.DACL()
	if err != nil || acl == nil || acl.AceCount != 1 {
		t.Fatal("expected one pipe ACE", err)
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	var ace *windows.ACCESS_ALLOWED_ACE
	if err := windows.GetAce(acl, 0, &ace); err != nil {
		t.Fatal(err)
	}
	if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || !(*windows.SID)(unsafe.Pointer(&ace.SidStart)).Equals(user.User.Sid) {
		t.Fatal("pipe is not private to the current user")
	}
	if err := conn.SetReadDeadline(time.Now().Add(20 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if _, err := conn.Read(make([]byte, 1)); !errors.Is(err, os.ErrDeadlineExceeded) {
		var timeout net.Error
		if !errors.As(err, &timeout) || !timeout.Timeout() {
			t.Fatalf("pipe read deadline: %v", err)
		}
	}
}

func TestPipeIdentity(t *testing.T) {
	if pipeName(profile) != `\\.\pipe\novadesk-xipu-f4a29bc68178e627da6fe66c4adc9b68` {
		t.Fatal("unexpected pipe name")
	}
	if ln, err := listen("", strings.ToUpper(profile)); err == nil {
		ln.Close()
		t.Fatal("accepted invalid profile")
	}
	ln, err := listen("", profile)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if second, err := listen("", profile); err == nil {
		second.Close()
		t.Fatal("accepted duplicate listener")
	}
}

func TestIdleExpiryAfterClockRollback(t *testing.T) {
	ctx, stop := context.WithCancelCause(t.Context())
	defer stop(nil)
	limit, err := newSessionLimit(50 * time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	limit.wall = limit.wall.Add(time.Hour)
	if err := armLifetime(ctx, 0, limit, stop); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ctx.Done():
		if context.Cause(ctx) != errExpired {
			t.Fatal(context.Cause(ctx))
		}
	case <-time.After(2 * time.Second):
		t.Fatal("wall-clock change extended an idle session")
	}
}
