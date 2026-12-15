package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"
)

const profile = "12345678-1234-1234-1234-1234567890ab"

func TestMain(m *testing.M) {
	if len(os.Args) == 3 && os.Args[1] == "test-owner" {
		if _, err := prepareProcess(); err != nil {
			os.Exit(10)
		}
		if run(context.Background(), []string{os.Args[0]}, os.Args[2], profile, "modern", os.Stdout, time.Hour) != nil {
			os.Exit(11)
		}
		os.Exit(0)
	}
	if len(os.Args) == 2 && os.Args[1] == "test-browser" {
		if runtime.GOOS == "windows" {
			time.Sleep(30 * time.Second)
		} else {
			_, _ = io.Copy(io.Discard, os.Stdin)
		}
		os.Exit(0)
	}

	if len(os.Args) == 4 && os.Args[1] == "serve" && os.Args[2] == profile && os.Args[3] == "modern" {
		os.Exit(fakeCatalog())
	}
	os.Exit(m.Run())
}

// Re-exec this test binary as Catalog. Only stdin/stdout connect it to the companion.
func fakeCatalog() int {
	if marker := os.Getenv("TEST_CATALOG_TREE"); marker != "" {
		browser := exec.Command(os.Args[0], "test-browser")
		browserInput, err := browser.StdinPipe()
		if err != nil || browser.Start() != nil {
			return 7
		}
		defer browserInput.Close()
		if err := os.WriteFile(marker, []byte(fmt.Sprintf("%d %d", os.Getpid(), browser.Process.Pid)), 0600); err != nil {
			return 8
		}
		if runtime.GOOS == "darwin" {
			_, _ = io.Copy(io.Discard, os.Stdin)
		} else {
			time.Sleep(30 * time.Second)
		}
		return 0
	}

	if os.Getenv("TEST_CATALOG_REJECT") == "1" {
		fmt.Println(`{"error":"Sign-in window closed."}`)
		return 1
	}
	if os.Getenv("TEST_CATALOG_EOF") == "1" {
		fmt.Print(`{"ready":true,"models":[{"id":"test","name":"Test Model"}]}`)
		os.Stdout.Close()
		_, _ = io.Copy(io.Discard, os.Stdin)
		return 0
	}
	fmt.Println(`{"ready":true,"models":[{"id":"test","name":"Test Model"},{"id":"vision","name":"Vision","multimodal":true}]}`)
	if os.Getenv("TEST_STALLED_WORKER") == "1" {
		time.Sleep(30 * time.Second)
		return 0
	}
	input := bufio.NewScanner(os.Stdin)
	var pending string
	for input.Scan() {
		var msg struct {
			Type, Job, Op string
			Payload       struct {
				Session string `json:"session_name"`
				Text    string
				Model   string
			}
		}
		if json.Unmarshal(input.Bytes(), &msg) != nil || msg.Job == "" {
			return 2
		}
		if pending != "" {
			if msg.Type != "cancel" || msg.Job != pending {
				return 3
			}
			pending = ""
			continue
		}
		if msg.Type != "req" {
			return 4
		}
		emit := func(e string) { fmt.Printf("{\"type\":\"evt\",\"evt\":{\"job\":%q,%s}}\n", msg.Job, e) }
		switch msg.Op {
		case "models":
			emit(`"kind":"result","result":{"code":0,"data":{"models":[{"value":"test","label":"Test Model"}]}}`)
		case "chat":
			if msg.Payload.Session != "XIPU AI (NovaDesk)" || msg.Payload.Model != "test" {
				return 5
			}
			switch msg.Payload.Text {
			case "missing":
				emit(`"kind":"error","code":"school_session_not_found","stage":"session_read","message":"Dedicated conversation missing."`)
				continue
			case "auth":
				emit(`"kind":"error","code":"school_auth_required","stage":"authentication","message":"Sign in again."`)
				fmt.Println(`{"expired":true}`)
				continue
			case "truncated":
				emit(`"kind":"event","event":{"type":"string","data":"partial"}`)
				fmt.Printf(`{"type":"evt","evt":{"job":%q,"kind":"done"}}`, msg.Job)
				return 0
			case "exit":
				return 0
			case "hold", "expire":
				emit(`"kind":"event","event":{"type":"string","data":"partial"}`)
				pending = msg.Job
				if msg.Payload.Text == "expire" {
					fmt.Println(`{"expired":true}`)
				}
				continue
			case "pid":
				emit(fmt.Sprintf(`"kind":"event","event":{"type":"string","data":"%d"}`, os.Getpid()))
			default:
				emit(`"kind":"event","event":{"type":"string","data":"hello"}`)
			}
		default:
			return 6
		}
		emit(`"kind":"done"`)
	}
	return 0
}

func tempDir(t *testing.T) string {
	t.Helper()
	parent := ""
	if runtime.GOOS != "windows" {
		// Socket fixtures must fit in sockaddr_un even when TMPDIR is long.
		parent = "/tmp"
	}
	dir, err := os.MkdirTemp(parent, "xipu-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return dir
}

type fixture struct {
	client *http.Client
	dir    string
	stop   context.CancelFunc
	done   chan struct{}
	err    error
}

func start(t *testing.T, lifetime time.Duration) *fixture {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := tempDir(t)
	tr := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return dial(ctx, dir)
	}}
	t.Cleanup(tr.CloseIdleConnections)
	ctx, stop := context.WithCancel(context.Background())
	f := &fixture{&http.Client{Transport: tr, Timeout: 5 * time.Second}, dir, stop, make(chan struct{}), nil}
	r, w := io.Pipe()
	go func() {
		f.err = run(ctx, []string{exe}, dir, profile, "modern", w, lifetime)
		w.CloseWithError(f.err)
		close(f.done)
	}()
	t.Cleanup(func() { stop(); r.Close(); f.wait(t) })
	ready, err := io.ReadAll(r) // EOF must arrive while the child and listener are still alive.
	if err != nil || string(ready) != `{"ready":true,"models":[{"id":"test","name":"Test Model"},{"id":"vision","name":"Vision","multimodal":true}]}`+"\n" {
		t.Fatalf("ready = %q, err = %v", ready, err)
	}
	checkEndpoint(t, dir)
	return f
}

func (f *fixture) wait(t *testing.T) {
	t.Helper()
	select {
	case <-f.done:
		if f.err != nil {
			t.Errorf("companion exit: %v", f.err)
		}
		checkRemoved(t, f.dir)
	case <-time.After(5 * time.Second):
		t.Error("companion failed to stop")
	}
}

func (f *fixture) request(t *testing.T, ctx context.Context, method, path, body string) *http.Response {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, method, "http://localhost"+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+profile)
	res, err := f.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	return res
}

func (f *fixture) chat(t *testing.T, ctx context.Context, message string, stream bool) *http.Response {
	t.Helper()
	return f.request(t, ctx, "POST", "/v1/chat/completions", fmt.Sprintf(`{"model":"test","stream":%t,"messages":[{"role":"user","content":%q}]}`, stream, message))
}

func checkBody(t *testing.T, res *http.Response, status int, fragments ...string) string {
	t.Helper()
	data, err := io.ReadAll(res.Body)
	res.Body.Close()
	if err != nil || res.StatusCode != status {
		t.Fatalf("status %d, body %q, err %v", res.StatusCode, data, err)
	}
	for _, part := range fragments {
		if !strings.Contains(string(data), part) {
			t.Fatalf("missing %q in %s", part, data)
		}
	}
	return string(data)
}

func TestBridgeOverSocket(t *testing.T) {
	f := start(t, time.Hour)
	ctx := t.Context()
	checkBody(t, f.request(t, ctx, "GET", "/health", ""), 200, `"ok":true`, `"busy":false`, `"tabs":1`, `"transport":"stdio"`)
	checkBody(t, f.request(t, ctx, "GET", "/v1/models", ""), 200, `"id":"test"`, `"name":"Test Model"`)
	checkBody(t, f.chat(t, ctx, "missing", false), 400, "school_session_not_found", "Dedicated conversation missing.", "session_read")
	checkBody(t, f.chat(t, ctx, "hello", true), 200, `"content":"hello"`, "data: [DONE]")

	for _, tc := range []struct {
		host, token, method, path string
		status                    int
	}{
		{"example.invalid", profile, "POST", "/retire", 403},
		{"localhost", "wrong", "POST", "/retire", 401},
		{"localhost", "", "GET", "/v1/models", 401},
		{"localhost", "", "GET", "/health", 401},
		{"localhost", "", "POST", "/v1/responses", 401},
		{"localhost", profile, "GET", "/v1/responses", 404},
		{"localhost", profile, "POST", "/v1/messages", 404},
		{"localhost", profile, "GET", "/retire", 404},
	} {
		req, err := http.NewRequest(tc.method, "http://localhost"+tc.path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Host = tc.host
		req.Header.Set("Authorization", "Bearer "+tc.token)
		res, err := f.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		checkBody(t, res, tc.status)
	}
	var completion struct {
		Choices []struct{ Message struct{ Content string } }
	}
	if err := json.Unmarshal([]byte(checkBody(t, f.chat(t, ctx, "pid", false), 200)), &completion); err != nil || len(completion.Choices) != 1 {
		t.Fatalf("child pid response: %v", err)
	}
	pid, err := strconv.Atoi(completion.Choices[0].Message.Content)
	if err != nil || pid <= 1 {
		t.Fatal("invalid child pid")
	}
	checkBody(t, f.request(t, ctx, "POST", "/retire", ""), 204)
	f.wait(t)
	if !processGone(pid) {
		t.Fatal("Catalog still exists after retirement")
	}
}

func TestClientCancelKeepsCatalog(t *testing.T) {
	f := start(t, time.Hour)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	res := f.chat(t, ctx, "hold", true)
	if res.StatusCode != 200 {
		t.Fatal(res.Status)
	}
	checkBody(t, f.chat(t, t.Context(), "hello", false), 503, "bridge_busy")
	cancel()
	res.Body.Close()
	// Probe for slot release. The child requires the matching cancel before another request.
	for deadline := time.Now().Add(2 * time.Second); time.Now().Before(deadline); {
		res := f.request(t, t.Context(), "GET", "/v1/models", "")
		if res.StatusCode == 200 {
			checkBody(t, res, 200, "Test Model")
			return
		}
		checkBody(t, res, 503, "bridge_busy")
		time.Sleep(time.Millisecond)
	}
	t.Fatal("cancel did not release the request slot")
}

func TestTerminalEvents(t *testing.T) {
	for _, tc := range []struct {
		message string
		status  int
		parts   []string
	}{
		{"auth", 502, []string{"school_auth_required", "Sign in again."}},
		{"expire", 200, []string{`"content":"partial"`, "event: error", "school_auth_required", "data: [DONE]"}},
		{"truncated", 200, []string{`"content":"partial"`, "event: error", "school_tab_disconnected"}},
		{"exit", 503, []string{"school_tab_disconnected"}},
	} {
		t.Run(tc.message, func(t *testing.T) {
			f := start(t, time.Hour)
			checkBody(t, f.chat(t, t.Context(), tc.message, true), tc.status, tc.parts...)
			f.wait(t)
		})
	}
}

func TestResponsesStreamFailure(t *testing.T) {
	f := start(t, time.Hour)
	res := f.request(t, t.Context(), "POST", "/v1/responses", `{"model":"test","input":"expire","stream":true}`)
	checkBody(t, res, 200, "event: response.output_text.delta", "partial", "event: response.failed", "school_auth_required")
	f.wait(t)
}

func TestStopDuringStream(t *testing.T) {
	for _, reason := range []string{"lifetime", "retire", "signal context"} {
		t.Run(reason, func(t *testing.T) {
			lifetime := time.Hour
			if reason == "lifetime" {
				lifetime = time.Second
			}
			f := start(t, lifetime)
			res := f.chat(t, t.Context(), "hold", true)
			code := "school_tab_disconnected"
			switch reason {
			case "retire":
				checkBody(t, f.request(t, t.Context(), "POST", "/retire", ""), 204)
			case "signal context":
				f.stop()
			default:
				code = "school_auth_required"
			}
			checkBody(t, res, 200, "partial", "event: error", code, "data: [DONE]")
			f.wait(t)
		})
	}
}

func TestSignInRejectsUnterminatedReady(t *testing.T) {
	t.Setenv("TEST_CATALOG_EOF", "1")
	checkRejectedSignIn(t, "Catalog stopped before returning a valid sign-in result")
}

func TestRejectedSignIn(t *testing.T) {
	t.Setenv("TEST_CATALOG_REJECT", "1")
	checkRejectedSignIn(t, "School sign-in failed before the model list was ready.")
}

func checkRejectedSignIn(t *testing.T, want string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(tempDir(t), "cache")
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	defer w.Close()
	err = run(t.Context(), []string{exe}, dir, profile, "modern", w, time.Hour)
	if err == nil || err.Error() != want {
		t.Fatalf("sign-in error: %v", err)
	}
	if _, err = os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("created session directory: %v", err)
	}
}

func TestLimitOnEveryCall(t *testing.T) {
	limit, err := newSessionLimit(24 * time.Hour)
	if err != nil || time.Until(limit.wall) > 12*time.Hour || time.Until(limit.wall) < 11*time.Hour {
		t.Fatalf("lifetime cap: %v %v", limit.wall, err)
	}
	for _, expired := range []sessionLimit{
		{wall: time.Now().Add(-time.Second), boot: limit.boot},
		{wall: limit.wall, boot: 0},
	} {
		ctx, stop := context.WithCancelCause(t.Context())
		r := httptest.NewRequest("GET", "http://localhost/v1/models", nil)
		r.Header.Set("Authorization", "Bearer "+profile)
		w := httptest.NewRecorder()
		routes(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Fatal("expired call reached bridge") }), profile, expired, stop).ServeHTTP(w, r)
		if w.Code != 502 || context.Cause(ctx) != errExpired {
			t.Fatal("expired call was accepted")
		}
	}
}

// Kill the companion during sign-in, before readiness or any cleanup defer can run.
func TestAbruptOwnerExit(t *testing.T) {
	dir := t.TempDir()
	marker := filepath.Join(dir, "tree")
	t.Setenv("TEST_CATALOG_TREE", marker)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	owner := exec.Command(exe, "test-owner", dir)
	owner.Env = append(os.Environ(), "TMPDIR="+dir)
	if err := owner.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { owner.Process.Kill(); owner.Wait() })
	var worker, browser int
	for end := time.Now().Add(10 * time.Second); time.Now().Before(end); {
		if data, err := os.ReadFile(marker); err == nil {
			if n, _ := fmt.Sscanf(string(data), "%d %d", &worker, &browser); n == 2 {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	if worker <= 1 || browser <= 1 {
		t.Fatal("worker tree did not start")
	}
	if err := owner.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); {
		if processGone(worker) && processGone(browser) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("orphaned processes: worker=%t browser=%t", !processGone(worker), !processGone(browser))
}

func TestSignInErrorCodes(t *testing.T) {
	for _, tc := range []struct{ code, want string }{
		{"browser_unavailable", "Install Chrome, Edge, or Chromium"},
		{"login_timeout", "Start sign-in again"},
		{"", "School sign-in failed"},
		{"unexpected-private-fixture", "School sign-in failed"},
	} {
		line := fmt.Sprintf(`{"code":%q,"error":"upstream private-fixture"}`, tc.code)
		_, err := readReady(bufio.NewScanner(strings.NewReader(line)))
		if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "private-fixture") {
			t.Fatal("unexpected handling of a worker error")
		}
	}
}

func TestBlockedWorkerWrite(t *testing.T) {
	t.Setenv("TEST_STALLED_WORKER", "1")
	f := start(t, time.Hour)
	f.client.Timeout = 20 * time.Second
	checkBody(t, f.chat(t, t.Context(), strings.Repeat("x", 2<<20), false), 502, "native_disconnected")
	f.wait(t)
}
