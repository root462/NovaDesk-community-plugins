package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// IPC fixtures use built-in defaults independently of the user's settings.
var run = defaultSettings("").run

func TestPluginSettingsDirectory(t *testing.T) {
	base := t.TempDir()
	t.Setenv("NOVADESK_XIPU_CONFIG_DIR", "")
	t.Setenv("HOME", base)
	t.Setenv("XDG_CONFIG_HOME", base)
	t.Setenv("AppData", base)
	t.Setenv("XIPU_BRIDGE_CONFIG_DIR", filepath.Join(base, "standalone"))
	want := filepath.Join(base, "novadesk-plugin-xipu-ai")
	if runtime.GOOS == "darwin" {
		want = filepath.Join(base, "Library", "Application Support", "novadesk-plugin-xipu-ai")
	}
	if dir, err := settingsDir(); err != nil || dir != want {
		t.Fatalf("settingsDir() = %q, %v; want %q", dir, err, want)
	}
	if runtime.GOOS == "linux" {
		t.Setenv("XDG_CONFIG_HOME", "relative")
		want := filepath.Join(base, ".config", "novadesk-plugin-xipu-ai")
		if dir, err := settingsDir(); err != nil || dir != want {
			t.Fatalf("relative XDG_CONFIG_HOME: got %q, %v; want %q", dir, err, want)
		}
	}
	t.Setenv("NOVADESK_XIPU_CONFIG_DIR", base)
	if dir, err := settingsDir(); err != nil || dir != base {
		t.Fatalf("override = %q, %v", dir, err)
	}
	t.Setenv("NOVADESK_XIPU_CONFIG_DIR", "relative")
	if _, err := settingsDir(); err == nil || !strings.Contains(err.Error(), "absolute") {
		t.Fatalf("relative override error = %v", err)
	}
}

func TestPluginSettingsDefaultsAndReplacement(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "plugin")
	settings, err := loadSettings(dir)
	if err != nil || settings.dir != dir || settings.SessionName != "XIPU AI (NovaDesk)" ||
		settings.DefaultModel != "" || settings.Thinking != "minimal" || settings.Online ||
		settings.ChatTimeoutSeconds != 300 || settings.ModelTimeoutSeconds != 30 || settings.IdleTimeoutSeconds != 90 ||
		!settings.IncludeReasoning || settings.OmitHistoricalImages || settings.DebugCaptureRequests || settings.DebugWebSession {
		t.Fatalf("defaults = %+v, %v", settings, err)
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("loading defaults touched the filesystem: %v", err)
	}
	raw := `{"default_model":"test","thinking":"high","online":true,"chat_timeout_seconds":120,
		"model_timeout_seconds":15,"idle_timeout_seconds":60,"include_reasoning":false,
		"omit_historical_images":true,"debug_capture_requests":true,"debug_web_session":true}`
	if err := writeSettings(dir, strings.NewReader(raw)); err != nil {
		t.Fatal(err)
	}
	settings, err = loadSettings(dir)
	if err != nil || settings.DefaultModel != "test" || settings.Thinking != "high" || !settings.Online ||
		settings.ChatTimeoutSeconds != 120 || settings.ModelTimeoutSeconds != 15 || settings.IdleTimeoutSeconds != 60 ||
		settings.IncludeReasoning || !settings.OmitHistoricalImages || !settings.DebugCaptureRequests || !settings.DebugWebSession {
		t.Fatalf("custom settings = %+v, %v", settings, err)
	}
	path := filepath.Join(dir, "settings.json")
	if info, err := os.Stat(path); err != nil || (runtime.GOOS != "windows" && info.Mode().Perm() != 0600) {
		t.Fatalf("settings file mode: %v, %v", info, err)
	}
	if err := writeSettings(dir, strings.NewReader(`{"thinking":"invalid"}`)); err == nil {
		t.Fatal("invalid replacement succeeded")
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != raw {
		t.Fatalf("failed replacement changed settings: %q, %v", data, err)
	}
	if err := writeSettings(dir, strings.NewReader(`{}`)); err != nil {
		t.Fatal(err)
	}
	if settings, err := loadSettings(dir); err != nil || settings != defaultSettings(dir) {
		t.Fatalf("settings after replacement = %+v, %v", settings, err)
	}
}

func TestPluginSettingsRejectInvalidInput(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	for raw, message := range map[string]string{
		`{"port":8765}`: "port", `{"allowed_origins":[]}`: "allowed_origins", `{"session_name":"test"}`: "session_name",
		`{"ONLINE":true}`: "ONLINE", `{"online":true,"online":false}`: "repeated", `{"online":null}`: "null",
		`{"debug_capture_requests":1}`: "debug_capture_requests", `{"debug_web_session":"true"}`: "debug_web_session",
		`{"default_model":" untrimmed"}`: "default_model", `{"thinking":"auto"}`: "thinking",
		`{"chat_timeout_seconds":9}`: "chat_timeout_seconds", `{"model_timeout_seconds":121}`: "model_timeout_seconds",
		`{"idle_timeout_seconds":301}`: "idle_timeout_seconds", "[]": "object", "null": "object", "{}{}": "object",
		string([]byte{0xff}): "UTF-8", "{}" + strings.Repeat(" ", 64<<10): "64 KiB",
	} {
		if err := os.WriteFile(path, []byte(raw), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := loadSettings(dir); err == nil || !strings.Contains(err.Error(), path) || !strings.Contains(err.Error(), message) {
			t.Fatalf("expected settings path and %q in error, got %v", message, err)
		}
	}
}

func TestPluginSettingsRejectSymlinks(t *testing.T) {
	base := t.TempDir()
	dir := filepath.Join(base, "plugin")
	if err := os.Symlink(t.TempDir(), dir); err != nil {
		if runtime.GOOS == "windows" {
			t.Skipf("symlinks unavailable: %v", err)
		}
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(base, "missing"), filepath.Join(base, "settings.json")); err != nil {
		t.Fatal(err)
	}
	for _, unsafe := range []string{dir, base} {
		if _, err := loadSettings(unsafe); err == nil {
			t.Fatal("loaded settings through a symlink")
		}
		if err := writeSettings(unsafe, strings.NewReader("{}")); err == nil {
			t.Fatal("wrote settings through a symlink")
		}
	}
}

func TestPluginLegacyWorkerEnvironment(t *testing.T) {
	const flag = "XIPU_LEGACY_WEB_SESSION=1"
	for _, frontend := range []string{"modern", "v3"} {
		for _, enabled := range []bool{false, true} {
			settings := defaultSettings("")
			settings.DebugWebSession = enabled
			env := []string{flag, "XIPU_LEGACY_WEB_SESSION_EXTRA=keep", "xipu_legacy_web_session=unexpected"}
			want := []string{"XIPU_LEGACY_WEB_SESSION_EXTRA=keep"}
			if runtime.GOOS != "windows" {
				want = append(want, "xipu_legacy_web_session=unexpected")
			}
			if enabled && frontend == "v3" {
				want = append(want, flag)
			}
			if got := settings.workerEnv(env, frontend); !slices.Equal(got, want) {
				t.Fatalf("%s debug=%t: child environment = %v, want %v", frontend, enabled, got, want)
			}
		}
	}
}
