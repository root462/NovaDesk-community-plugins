package main

import (
	"flag"
	"fmt"
	"os"

	"github.com/mos/novadesk-model-guard/internal/check"
)

func main() {
	var (
		dataDir      string
		gate         string
		addr         string
		owned        bool
		novadeskConfig string
		novadeskPath   string
		cloudflared  string
	)
	flag.StringVar(&dataDir, "data", "", "data directory (state db, logs)")
	flag.StringVar(&gate, "gate", "", "gate middleware js file to publish")
	flag.StringVar(&addr, "addr", "127.0.0.1:0", "management api listen address")
	flag.BoolVar(&owned, "owned", false, "started by the novadesk plugin host; print startup info as one json line")
	flag.StringVar(&novadeskConfig, "novadesk-config", "", "NovaDesk configuration directory for group isolation")
	flag.StringVar(&cloudflared, "cloudflared", "", "cloudflared executable for the temporary remote console")
	flag.StringVar(&novadeskPath, "novadesk", "", "NovaDesk executable for discovering automatic groups")
	flag.Parse()

	if dataDir == "" {
		fmt.Fprintln(os.Stderr, "-data is required")
		os.Exit(2)
	}
	if gate == "" {
		fmt.Fprintln(os.Stderr, "-gate is required")
		os.Exit(2)
	}
	if err := check.Run(check.Options{
		DataDir:      dataDir,
		GatePath:     gate,
		Addr:         addr,
		PluginOwned:  owned,
		NovaDeskConfig: novadeskConfig,
		NovaDeskPath:   novadeskPath,
		Cloudflared:  cloudflared,
	}); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
