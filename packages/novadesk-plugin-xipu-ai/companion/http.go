package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"
)

func routes(handler http.Handler, id string, limit sessionLimit, stop context.CancelCauseFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !strings.EqualFold(r.Host, "localhost") {
			http.Error(w, "use Host localhost", http.StatusForbidden)
			return
		}
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+id)) != 1 {
			http.Error(w, "invalid profile credential", http.StatusUnauthorized)
			return
		}
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/retire":
		case r.Method == http.MethodGet && (r.URL.Path == "/v1/models" || r.URL.Path == "/health"):
		case r.Method == http.MethodPost && (r.URL.Path == "/v1/chat/completions" || r.URL.Path == "/v1/responses"):
		default:
			http.NotFound(w, r)
			return
		}
		if limit.expired() {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadGateway)
			_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{
				"code": "school_auth_required", "stage": "authentication", "message": errExpired.Error(),
			}})
			stop(errExpired)
			return
		}
		if r.URL.Path == "/retire" {
			w.WriteHeader(http.StatusNoContent)
			stop(nil)
			return
		}
		handler.ServeHTTP(w, r)
	})
}
