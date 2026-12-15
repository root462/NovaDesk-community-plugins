// Command companion serves a signed-in Catalog child over private local IPC.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"

	"regexp"
	"runtime"
	"sync"
	"syscall"
	"time"

	"github.com/zerlight/novadesk-plugin-xipu-ai/internal/bridge"
)

var uuid = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
var errExpired = errors.New("The school sign-in expired. Sign in again.")

const maxLifetime = 12 * time.Hour

type sessionLimit struct {
	wall time.Time
	boot time.Duration
}

func newSessionLimit(lifetime time.Duration) (sessionLimit, error) {
	now, err := uptime()
	lifetime = min(lifetime, maxLifetime)
	return sessionLimit{time.Now().UTC().Add(lifetime), now + lifetime}, err
}

func (l sessionLimit) expired() bool {
	now, err := uptime()
	return err != nil || now >= l.boot || !time.Now().Before(l.wall)
}

func main() {
	if err := launch(); err != nil {
		// stdout is already closed if the detached caller received readiness.
		_ = json.NewEncoder(os.Stdout).Encode(map[string]string{"error": err.Error()})
		os.Exit(1)
	}
}

func launch() error {
	if len(os.Args) == 2 && os.Args[1] == "session-lock" {
		return holdSessionLock()
	}
	setSettings := len(os.Args) == 2 && os.Args[1] == "set-settings"
	if !setSettings && (len(os.Args) != 3 || !uuid.MatchString(os.Args[1]) || (os.Args[2] != "v3" && os.Args[2] != "modern")) {
		return errors.New("usage: companion <lowercase UUID> <v3|modern> or companion set-settings < settings.json")
	}
	configDir, err := settingsDir()
	if err != nil {
		return err
	}
	if setSettings {
		return writeSettings(configDir, os.Stdin)
	}
	settings, err := loadSettings(configDir)
	if err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	dir, err := socketDir()
	if err != nil {
		return err
	}
	// A launcher that closes stdout during sign-in must still run child/socket cleanup.
	signal.Ignore(syscall.SIGPIPE)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM, syscall.SIGHUP)
	defer stop()
	cleanup, err := prepareProcess()
	if err != nil {
		return errors.New("could not secure the worker process tree")
	}
	err = settings.run(ctx, workerCommand(exe), dir, os.Args[1], os.Args[2], os.Stdout, maxLifetime)
	if cleanup != nil {
		err = errors.Join(err, cleanup())
	}
	return err
}

type catalogReady struct {
	Ready  bool `json:"ready"`
	Models []struct {
		ID         string `json:"id"`
		Name       string `json:"name"`
		Multimodal bool   `json:"multimodal,omitempty"`
	} `json:"models"`
	Error string `json:"error,omitempty"`
	Code  string `json:"code,omitempty"`
}

func readReady(lines *bufio.Scanner) (catalogReady, error) {
	var msg catalogReady
	if !lines.Scan() || json.Unmarshal(lines.Bytes(), &msg) != nil {
		return msg, errors.New("Catalog stopped before returning a valid sign-in result")
	}
	if msg.Error != "" || msg.Code != "" {
		switch msg.Code {
		case "browser_unavailable":
			return msg, errors.New("Could not start a browser. Install Chrome, Edge, or Chromium, or set XIPU_CHROMIUM_EXECUTABLE_PATH to its executable.")
		case "login_timeout":
			return msg, errors.New("School sign-in timed out. Start sign-in again and complete it in the browser window.")
		default:
			return msg, errors.New("School sign-in failed before the model list was ready.")
		}
	}
	if !msg.Ready || len(msg.Models) == 0 {
		return msg, errors.New("Catalog did not return a signed-in model list")
	}
	for _, m := range msg.Models {
		if m.ID == "" || m.Name == "" {
			return msg, errors.New("Catalog returned an invalid model")
		}
	}
	return msg, nil
}

func readEvents(lines *bufio.Scanner, handler *bridge.Server, limit sessionLimit) error {
	for lines.Scan() {
		var msg map[string]json.RawMessage
		if json.Unmarshal(lines.Bytes(), &msg) != nil {
			return errors.New("invalid Catalog JSON")
		}
		if string(msg["expired"]) == "true" || limit.expired() {
			return errExpired
		}
		if string(msg["type"]) != `"evt"` {
			return errors.New("expected a Catalog event")
		}
		if err := handler.Receive(msg); err != nil {
			return err
		}
	}
	if err := lines.Err(); err != nil {
		return err
	}
	return io.EOF
}

func (settings pluginSettings) run(parent context.Context, worker []string, dir, id, frontend string, output io.WriteCloser, lifetime time.Duration) error {
	ctx, stop := context.WithCancelCause(parent)
	defer stop(nil)
	child := exec.Command(worker[0], append(worker[1:], "serve", id, frontend)...)
	child.Env = settings.workerEnv(child.Environ(), frontend)
	release := configureChild(child)
	defer release()
	commandReader, in, err := os.Pipe()
	if err != nil {
		return err
	}
	defer in.Close()
	child.Stdin = commandReader
	out, err := child.StdoutPipe()
	if err != nil {
		commandReader.Close()
		return err
	}
	err = child.Start()
	commandReader.Close()
	if err != nil {
		if runtime.GOOS != "darwin" && (errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist)) {
			return errors.New("Node.js was not found. Install Node.js or set NOVADESK_XIPU_NODE to its absolute executable path.")
		}
		return errors.New("could not start the school browser worker")
	}
	// EOF gives the worker time to close its browser. Kill stragglers before
	// Wait releases the process ID, including when sign-in has not finished.
	killed := make(chan struct{})
	context.AfterFunc(ctx, func() {
		time.AfterFunc(time.Second, func() {
			killChild(child)
			out.Close()
			close(killed)
		})
		in.Close()
	})
	defer func() {
		stop(nil)
		<-killed
		child.Wait()
	}()

	lines := bufio.NewScanner(out)
	lines.Buffer(make([]byte, 4096), 8<<20)
	// Only a newline finishes a worker frame. EOF cannot establish a live session.
	lines.Split(func(data []byte, _ bool) (int, []byte, error) {
		return bufio.ScanLines(data, false)
	})
	ready, err := readReady(lines)
	if err != nil {
		return err
	}
	limit, err := newSessionLimit(lifetime)
	if err != nil {
		return err
	}
	if err := armLifetime(ctx, child.Process.Pid, limit, stop); err != nil {
		return fmt.Errorf("arm session deadline: %w", err)
	}
	ln, err := listen(dir, id)
	if err != nil {
		return err
	}
	defer ln.Close()

	var mu sync.Mutex
	var job string
	enc := json.NewEncoder(in)
	handler := bridge.New(bridge.Options{Key: id, Settings: settings.Settings, ConfigDir: settings.dir, Send: func(value any) error {
		// The bridge serializes requests and writes cancel before releasing the slot.
		msg := value.(map[string]any)
		mu.Lock()
		if limit.expired() {
			stop(errExpired)
		}
		if ctx.Err() != nil {
			mu.Unlock()
			return errors.New("Catalog is unavailable")
		}
		job = msg["job"].(string)
		mu.Unlock()
		// The bridge's response timeout starts only after this write returns.
		// Windows anonymous pipes do not support SetWriteDeadline.
		watchdog := time.AfterFunc(10*time.Second, func() { stop(os.ErrDeadlineExceeded) })
		err := enc.Encode(value)
		watchdog.Stop()
		if err != nil {
			stop(err)
		}
		return err
	}})
	defer handler.Close()
	if err := handler.Receive(map[string]json.RawMessage{"type": json.RawMessage(`"status"`), "tabs": json.RawMessage("1")}); err != nil {
		return err
	}
	server := &http.Server{
		ErrorLog: log.New(io.Discard, "", 0),
		Handler:  routes(handler, id, limit, stop), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10,
	}
	defer server.Close()
	go func() {
		if err := server.Serve(ln); !errors.Is(err, http.ErrServerClosed) {
			stop(err)
		}
	}()
	closeOnStop := context.AfterFunc(ctx, func() { output.Close() })
	err = json.NewEncoder(output).Encode(ready)
	closeOnStop()
	if err != nil {
		return errors.New("could not return the sign-in result")
	}
	if err := output.Close(); err != nil {
		return err
	}
	go func() { stop(readEvents(lines, handler, limit)) }()
	<-ctx.Done()

	// Queue the terminal error behind any complete frames before draining HTTP.
	// Closing the bridge first could discard a final school error or SSE delta.
	mu.Lock()
	lastJob := job
	mu.Unlock()
	if lastJob != "" {
		event := bridge.Event{Job: lastJob, Kind: "error", Code: "school_tab_disconnected", Message: "Catalog disconnected during the request.", Stage: json.RawMessage(`"connection"`)}
		if errors.Is(context.Cause(ctx), errExpired) {
			event.Code, event.Message, event.Stage = "school_auth_required", errExpired.Error(), json.RawMessage(`"authentication"`)
		}
		raw, _ := json.Marshal(event)
		go handler.Receive(map[string]json.RawMessage{"type": json.RawMessage(`"evt"`), "evt": raw})
	}
	drain, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return server.Shutdown(drain)
}
