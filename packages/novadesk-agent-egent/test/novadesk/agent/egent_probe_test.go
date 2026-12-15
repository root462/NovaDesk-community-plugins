package agent

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/yetone/novadesk/internal/agentplug"
)

// TestEgentIsDetectedByItsConfigFolder checks novadesk sees egent from the
// folder egent itself makes, wires the row to egent's own config file, and
// says egent has to be restarted.
func TestEgentIsDetectedByItsConfigFolder(t *testing.T) {
	dir := os.Getenv("EGENT_PLUGIN_DIR")
	if dir == "" {
		t.Skip("set EGENT_PLUGIN_DIR to this plugin's checkout")
	}
	home := t.TempDir()
	folder := filepath.Join(home, ".egent")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	config := filepath.Join(folder, "config.json")
	if err := os.WriteFile(config, []byte("{\"llm\":{\"provider\":\"openai\"}}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	p, err := agentplug.Compile(dir, filepath.Join(dir, "agents", "egent.mjs"))
	if err != nil {
		t.Fatalf("compile: %v", err)
	}
	a := plugged(here(home), p)
	if a.ID != "egent" || a.Name != "egent" {
		t.Fatalf("row is %q/%q", a.ID, a.Name)
	}
	if a.Path != config {
		t.Fatalf("path is %q, want %q", a.Path, config)
	}
	if a.Dir != folder {
		t.Fatalf("dir is %q, want %q", a.Dir, folder)
	}
	if !a.Detected() {
		t.Fatalf("egent is not detected with %s here", folder)
	}
	if a.Notice() == "" {
		t.Fatalf("no notice about restarting egent")
	}
	// the folder alone is the sign: with neither it nor an egent on PATH, the
	// row is not egent's (#7994's "a folder another app left is no sign")
	if err := os.RemoveAll(folder); err != nil {
		t.Fatal(err)
	}
	bare := plugged(here(home), p)
	bare.Bin = ""
	if bare.Detected() {
		t.Fatalf("egent is detected with no ~/.egent and no egent on PATH")
	}
}
