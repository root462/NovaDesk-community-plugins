package agentplug

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TestEgentAgentModule compiles the egent plugin's agent module with novadesk's
// own loader and asks it what it would write, so a change to the descriptor
// that novadesk would refuse fails here rather than in the Agents page.
func TestEgentAgentModule(t *testing.T) {
	dir := os.Getenv("EGENT_PLUGIN_DIR")
	if dir == "" {
		t.Skip("set EGENT_PLUGIN_DIR to this plugin's checkout")
	}
	file := filepath.Join(dir, "agents", "egent.mjs")
	a, err := Compile(dir, file)
	if err != nil {
		t.Fatalf("compile: %v", err)
	}
	if a.Desc.ID != "egent" || a.Desc.Model != "llm.model" {
		t.Fatalf("desc: %+v", a.Desc)
	}
	b, _ := json.Marshal(a.Desc)
	t.Logf("desc: %s", b)
	out, err := a.Connect(map[string]any{
		"gateway": map[string]any{
			"url": "http://127.0.0.1:3425",
			"v1":  "http://127.0.0.1:3425/v1",
			"key": "novadesk-egent",
		},
		"model":  map[string]any{"id": "codex/gpt-6.1-sol"},
		"models": []any{},
	})
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	want := map[string]any{
		"llm.provider": "openai",
		"llm.base_url": "http://127.0.0.1:3425/v1",
		"llm.api_key":  "novadesk-egent",
	}
	got, _ := json.Marshal(out)
	wantJSON, _ := json.Marshal(want)
	if string(got) != string(wantJSON) {
		t.Fatalf("connect writes %s, want %s", got, wantJSON)
	}
}
