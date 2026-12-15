// Command egentdiscover asks GitHub the question NovaDesk's Plugins page asks and
// says what NovaDesk makes of this plugin's repository. It is a program rather
// than a test because NovaDesk's tests run offline (internal/testenv.Offline),
// so the network half can only be tried from outside them.
//
// Run it from inside a NovaDesk checkout, where internal/plugin is importable:
//
//	cd <novadesk checkout>
//	mkdir -p cmd/egentdiscover && cp <this file> cmd/egentdiscover/main.go
//	go run ./cmd/egentdiscover jiawei666/novadesk-agent-egent
package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/yetone/novadesk/internal/plugin"
)

func main() {
	if len(os.Args) != 2 || !strings.Contains(os.Args[1], "/") {
		fmt.Fprintln(os.Stderr, "usage: egentdiscover owner/name")
		os.Exit(2)
	}
	repo := os.Args[1]
	// a throwaway NovaDesk folder: the real one's market cache stays as it is
	home, err := os.MkdirTemp("", "egentdiscover-")
	if err != nil {
		panic(err)
	}
	defer os.RemoveAll(home)
	for k, v := range map[string]string{
		"HOME": home, "USERPROFILE": home,
		"XDG_CONFIG_HOME": filepath.Join(home, ".config"),
		"XDG_CACHE_HOME":  filepath.Join(home, ".cache"),
		"XDG_DATA_HOME":   filepath.Join(home, ".local", "share"),
		"XDG_STATE_HOME":  filepath.Join(home, ".local", "state"),
	} {
		os.Setenv(k, v)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()

	// 1. the topic, as GitHub's search answers it: every page NovaDesk walks
	found, pages, total := searchWalk(ctx, repo)
	fmt.Printf("search: %d pages, %d repositories tagged, %s listed: %v\n", pages, total, repo, found)
	if !found {
		fmt.Fprintf(os.Stderr, "NOT FOUND: put the topic novadesk-plugin on %s\n", repo)
		os.Exit(1)
	}

	// 2. the list NovaDesk draws, asked until its reads are in (a page waits 8s,
	// and asks again 20s later: the first answers can be short on a cold cache)
	for ask := 1; ask <= 4; ask++ {
		list, err := plugin.TaggedRepos(ctx)
		fmt.Printf("discover ask %d: %d entries, err %v\n", ask, len(list), err)
		for _, t := range list {
			if strings.EqualFold(t.Repo, repo) {
				fmt.Printf("  %s: kind=%s name=%q package=%s@%s icon=%d bytes summary=%v\n",
					t.Repo, t.Kind, t.Name, t.Package, t.Version, len(t.Icon), t.Summary)
				return
			}
		}
		if ask < 4 {
			time.Sleep(20 * time.Second)
			plugin.TaggedAskAgain()
		}
	}
	fmt.Fprintf(os.Stderr, "the list stayed short of %s: NovaDesk reads a repository's package.json on its own schedule; run again, or open Plugins once and wait\n", repo)
	os.Exit(1)
}

// searchWalk follows topic:novadesk-plugin over every page, the query NovaDesk's
// own askTagged makes.
func searchWalk(ctx context.Context, repo string) (bool, int, int) {
	found, pages, total := false, 0, 0
	for page := 1; page <= 10; page++ {
		u := "https://api.github.com/search/repositories?q=topic:novadesk-plugin" +
			"+archived:false+fork:false&sort=stars&order=desc&per_page=100&page=" + strconv.Itoa(page)
		b, _, err := fetch(ctx, u)
		if err != nil {
			fmt.Fprintf(os.Stderr, "search page %d: %v\n", page, err)
			return found, pages, total
		}
		items, count := parseSearch(b)
		pages++
		total = count
		for _, full := range items {
			if strings.EqualFold(full, repo) {
				found = true
			}
		}
		if len(items) < 100 || page*100 >= count {
			break
		}
	}
	return found, pages, total
}
