package plugin

import (
	"os"
	"path/filepath"
	"testing"
)

// TestEgentPackageIsAnAgentPlugin checks novadesk finds the agent file this
// package's package.json names, and that the agent is all the package runs:
// nothing of egent's config is written by a Bun module of the plugin's.
func TestEgentPackageIsAnAgentPlugin(t *testing.T) {
	dir := os.Getenv("EGENT_PLUGIN_DIR")
	if dir == "" {
		t.Skip("set EGENT_PLUGIN_DIR to this plugin's checkout")
	}
	file, only := Agent(dir)
	if file != filepath.Join(dir, "agents", "egent.mjs") {
		t.Fatalf("agent file is %q", file)
	}
	if !only {
		t.Fatalf("the package runs something besides the agent")
	}
}
