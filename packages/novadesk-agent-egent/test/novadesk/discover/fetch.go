package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

// fetch is one GitHub read, with NovaDesk's own User-Agent. A token in
// GITHUB_TOKEN or GH_TOKEN is used when there is one: GitHub's search answers
// an anonymous caller ten times a minute, which a walk over every page uses up.
func fetch(ctx context.Context, u string) ([]byte, int, error) {
	c, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(c, http.MethodGet, u, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", "novadesk")
	req.Header.Set("Accept", "application/json")
	for _, k := range []string{"GITHUB_TOKEN", "GH_TOKEN"} {
		if v := os.Getenv(k); v != "" {
			req.Header.Set("Authorization", "Bearer "+v)
			break
		}
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return nil, res.StatusCode, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, res.StatusCode, fmt.Errorf("GitHub answered HTTP %d", res.StatusCode)
	}
	return b, res.StatusCode, nil
}

func parseSearch(b []byte) ([]string, int) {
	var p struct {
		Total int `json:"total_count"`
		Items []struct {
			FullName string `json:"full_name"`
		} `json:"items"`
	}
	if json.Unmarshal(b, &p) != nil {
		return nil, 0
	}
	out := make([]string, 0, len(p.Items))
	for _, it := range p.Items {
		out = append(out, it.FullName)
	}
	return out, p.Total
}
