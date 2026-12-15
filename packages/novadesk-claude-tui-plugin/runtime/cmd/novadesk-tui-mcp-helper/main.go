package main

import (
	"fmt"
	"os"

	"novadesk-tui-runtime/internal/claudebridge"
)

// The helper is the deployed NovaDesk implementation, rehosted without requiring
// a forked NovaDesk executable. It delegates tool execution to its parent runtime.
func main() {
	if err := claudebridge.RunMCP(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
