package edit

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestEgentConfigWriteProbe writes what the plugin's connect returns into a
// copy of a real egent config, then puts the user's own values back, and
// checks nothing else moved and the file comes back byte for byte.
func TestEgentConfigWriteProbe(t *testing.T) {
	src, err := os.ReadFile(os.Getenv("EGENT_PROBE_CONFIG"))
	if err != nil {
		t.Skipf("set EGENT_PROBE_CONFIG to a real ~/.egent/config.json: %v", err)
	}
	p := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(p, src, 0o600); err != nil {
		t.Fatal(err)
	}
	owned := []string{"llm.provider", "llm.base_url", "llm.api_key", "llm.model"}
	type was struct {
		value   string
		present bool
	}
	before := map[string]was{}
	for _, k := range owned {
		v, ok := GetJSON(p, k)
		before[k] = was{v, ok}
	}
	if err := SetJSON(p,
		KV{Path: "llm.provider", Value: "openai"},
		KV{Path: "llm.base_url", Value: "http://127.0.0.1:3425/v1"},
		KV{Path: "llm.api_key", Value: "novadesk-egent"},
		KV{Path: "llm.model", Value: "codex/gpt-6.1-sol"},
	); err != nil {
		t.Fatalf("set: %v", err)
	}
	for k, want := range map[string]string{
		"llm.provider": "openai",
		"llm.base_url": "http://127.0.0.1:3425/v1",
		"llm.api_key":  "novadesk-egent",
		"llm.model":    "codex/gpt-6.1-sol",
	} {
		if v, _ := GetJSON(p, k); v != want {
			t.Fatalf("%s is %q, want %q", k, v, want)
		}
	}
	checkOthers := func(step string) {
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		var got, want map[string]any
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatalf("%s: not JSON: %v", step, err)
		}
		if err := json.Unmarshal(src, &want); err != nil {
			t.Fatal(err)
		}
		for _, k := range []string{"timezone", "storage", "tools", "context", "observability"} {
			gb, gok := got[k]
			wb, wok := want[k]
			if gok != wok || mustJSON(gb) != mustJSON(wb) {
				t.Errorf("%s: %s changed: %s (was %s)", step, k, mustJSON(gb), mustJSON(wb))
			}
		}
		gl, _ := got["llm"].(map[string]any)
		wl, _ := want["llm"].(map[string]any)
		for k, wv := range wl {
			switch k {
			case "provider", "base_url", "api_key", "model":
				continue
			}
			if mustJSON(gl[k]) != mustJSON(wv) {
				t.Errorf("%s: llm.%s changed: %s (was %s)", step, k, mustJSON(gl[k]), mustJSON(wv))
			}
		}
	}
	checkOthers("after connect")
	// disconnect: what the user had goes back, a key that was absent deleted
	kvs := make([]KV, 0, len(owned))
	for _, k := range owned {
		w := before[k]
		if !w.present {
			if err := DelJSON(p, k); err != nil {
				t.Fatalf("del %s: %v", k, err)
			}
			continue
		}
		kvs = append(kvs, KV{Path: k, Value: w.value})
	}
	if len(kvs) > 0 {
		if err := SetJSON(p, kvs...); err != nil {
			t.Fatalf("restore: %v", err)
		}
	}
	checkOthers("after disconnect")
	back, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	if string(back) != string(src) {
		t.Errorf("disconnect did not give back the user's file\n--- got ---\n%s", back)
	}
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
