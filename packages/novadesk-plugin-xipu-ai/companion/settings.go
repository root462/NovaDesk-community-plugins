package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/zerlight/novadesk-plugin-xipu-ai/internal/config"
)

type pluginSettings struct {
	config.Settings
	dir string
}

func defaultSettings(dir string) pluginSettings {
	settings := config.Defaults().Settings
	settings.SessionName = "XIPU AI (NovaDesk)"
	return pluginSettings{Settings: settings, dir: dir}
}

func settingsDir() (string, error) {
	if dir := os.Getenv("NOVADESK_XIPU_CONFIG_DIR"); dir != "" {
		if !filepath.IsAbs(dir) {
			return "", errors.New("NOVADESK_XIPU_CONFIG_DIR must be an absolute directory path")
		}
		return filepath.Clean(dir), nil
	}
	base, err := os.UserConfigDir()
	if xdg := os.Getenv("XDG_CONFIG_HOME"); runtime.GOOS == "linux" && xdg != "" && !filepath.IsAbs(xdg) {
		base, err = os.UserHomeDir()
		base = filepath.Join(base, ".config")
	}
	if err != nil {
		return "", fmt.Errorf("locate plugin settings (or set NOVADESK_XIPU_CONFIG_DIR): %w", err)
	}
	if !filepath.IsAbs(base) {
		return "", errors.New("user configuration directory must be absolute; set NOVADESK_XIPU_CONFIG_DIR")
	}
	return filepath.Join(base, "novadesk-plugin-xipu-ai"), nil
}

func loadSettings(dir string) (pluginSettings, error) {
	settings := defaultSettings(dir)
	info, err := os.Lstat(dir)
	if errors.Is(err, os.ErrNotExist) {
		return settings, nil
	}
	if err != nil {
		return pluginSettings{}, err
	}
	if !info.IsDir() {
		return pluginSettings{}, fmt.Errorf("%s must be a directory, not a symlink or file", dir)
	}
	path := filepath.Join(dir, "settings.json")
	info, err = os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return settings, nil
	}
	if err != nil {
		return pluginSettings{}, err
	}
	if !info.Mode().IsRegular() {
		return pluginSettings{}, fmt.Errorf("%s must be a regular file", path)
	}
	f, err := os.Open(path)
	if err != nil {
		return pluginSettings{}, err
	}
	defer f.Close()
	if _, err := settings.decode(f); err != nil {
		return pluginSettings{}, fmt.Errorf("%s: %w", path, err)
	}
	return settings, nil
}

func writeSettings(dir string, input io.Reader) error {
	path := filepath.Join(dir, "settings.json")
	settings := defaultSettings(dir)
	data, err := settings.decode(input)
	if err != nil {
		return fmt.Errorf("cannot set %s: %w", path, err)
	}
	if err := config.AtomicWrite(path, data, 0600); err != nil {
		return fmt.Errorf("write %s: %w", path, err)
	}
	return nil
}

func (s *pluginSettings) decode(input io.Reader) ([]byte, error) {
	const maxSize = 64 << 10
	data, err := io.ReadAll(io.LimitReader(input, maxSize+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxSize {
		return nil, errors.New("settings exceed 64 KiB")
	}
	if !utf8.Valid(data) || !json.Valid(data) {
		return nil, errors.New("settings must contain one valid UTF-8 JSON object")
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if tok, _ := dec.Token(); tok != json.Delim('{') {
		return nil, errors.New("settings must be a JSON object")
	}
	fields := map[string]any{
		"default_model":          &s.DefaultModel,
		"thinking":               &s.Thinking,
		"online":                 &s.Online,
		"chat_timeout_seconds":   &s.ChatTimeoutSeconds,
		"model_timeout_seconds":  &s.ModelTimeoutSeconds,
		"idle_timeout_seconds":   &s.IdleTimeoutSeconds,
		"include_reasoning":      &s.IncludeReasoning,
		"omit_historical_images": &s.OmitHistoricalImages,
		"debug_capture_requests": &s.DebugCaptureRequests,
		"debug_web_session":      &s.DebugWebSession,
	}
	for dec.More() {
		tok, _ := dec.Token()
		name := tok.(string)
		field, ok := fields[name]
		if !ok {
			return nil, fmt.Errorf("unsupported or repeated setting %q", name)
		}
		delete(fields, name)
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, err
		}
		if string(value) == "null" {
			return nil, fmt.Errorf("%s cannot be null", name)
		}
		if err := json.Unmarshal(value, field); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
	}
	return data, config.ValidateSettings(s.Settings)
}

func (s pluginSettings) workerEnv(env []string, frontend string) []string {
	const key = "XIPU_LEGACY_WEB_SESSION"
	env = slices.DeleteFunc(env, func(entry string) bool {
		name, _, _ := strings.Cut(entry, "=")
		return name == key || (runtime.GOOS == "windows" && strings.EqualFold(name, key))
	})
	if frontend == "v3" && s.DebugWebSession {
		env = append(env, key+"=1")
	}
	return env
}
