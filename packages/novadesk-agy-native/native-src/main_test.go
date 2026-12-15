package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"testing"
	"time"
)

func closeForwarder(f *forwarder) {
	f.transport.CloseIdleConnections()
	f.emptyOnce.Transport.(*http.Transport).CloseIdleConnections()
}

func TestTransportUsesHTTP1AndNoAmbientProxy(t *testing.T) {
	forwarder, err := newForwarder("")
	if err != nil {
		t.Fatal(err)
	}
	defer closeForwarder(forwarder)
	if got := forwarder.transport.TLSClientConfig.NextProtos; len(got) != 1 || got[0] != "http/1.1" {
		t.Fatal(got)
	}
	if forwarder.transport.Proxy != nil {
		t.Fatal("an unset proxy must not read ambient proxy variables")
	}
	if !forwarder.emptyOnce.Transport.(*http.Transport).DisableKeepAlives {
		t.Fatal("empty idempotent POST must not use a replayable pooled connection")
	}
}

func TestExplicitProxyKeepsNoProxy(t *testing.T) {
	t.Setenv("NO_PROXY", "127.0.0.1")
	var proxied int
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { proxied++; w.WriteHeader(500) }))
	defer proxy.Close()
	origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("direct")) }))
	defer origin.Close()
	forwarder, err := newForwarder(proxy.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer closeForwarder(forwarder)
	response, err := forwarder.client.Get(origin.URL)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if string(body) != "direct" || proxied != 0 {
		t.Fatalf("body %q, proxied %d", body, proxied)
	}
}

func TestNoBodyGzipIsMetadata(t *testing.T) {
	for _, test := range []struct {
		method string
		status int
	}{{"HEAD", 200}, {"GET", 204}, {"GET", 304}} {
		response := &http.Response{StatusCode: test.status, Request: &http.Request{Method: test.method}, Header: http.Header{"Content-Encoding": []string{"gzip"}}, Body: http.NoBody}
		body, err := decodedBody(response)
		if err != nil {
			t.Fatalf("%s %d: %v", test.method, test.status, err)
		}
		body.Close()
	}
}

// This is the real process, not run() with os.Stdout replaced across test runners.
func TestHelperExitsAtEndOfStdin(t *testing.T) {
	binary := t.TempDir() + "/forwarder"
	command := exec.Command("go", "build", "-o", binary, ".")
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, output)
	}
	helper := exec.Command(binary)
	stdout, err := helper.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdin, err := helper.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := helper.Start(); err != nil {
		t.Fatal(err)
	}
	first := make(chan byte, 1)
	go func() {
		buffer := []byte{0}
		_, err := stdout.Read(buffer)
		if err == nil {
			first <- buffer[0]
		}
	}()
	select {
	case <-first:
	case <-time.After(3 * time.Second):
		helper.Process.Kill()
		t.Fatal("helper did not become ready")
	}
	stdin.Close()
	done := make(chan error, 1)
	go func() { done <- helper.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		helper.Process.Kill()
		t.Fatal("helper did not exit when its parent closed stdin")
	}
}
