package provider

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// TestEgentRowIconIsKept checks novadesk keeps the picture the plugin's
// agent.icon gives, as it keeps any plugin's: a data URI it stores at once.
func TestEgentRowIconIsKept(t *testing.T) {
	dir := os.Getenv("EGENT_PLUGIN_DIR")
	if dir == "" {
		t.Skip("set EGENT_PLUGIN_DIR to this plugin's checkout")
	}
	b, err := os.ReadFile(filepath.Join(dir, "agents", "egent.mjs"))
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`data:image/png;base64,[A-Za-z0-9+/=]+`).Find(b)
	if m == nil {
		t.Fatalf("the agent file holds no PNG data URI")
	}
	ic := PluginOwnIcon(string(m))
	if ic == "" {
		t.Fatalf("the row icon was not kept")
	}
	if !strings.HasPrefix(ic, "file:") {
		t.Fatalf("kept as %q, not a file novadesk serves", ic)
	}
	t.Logf("kept as %q", ic)
}
