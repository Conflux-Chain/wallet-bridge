//go:build windows || darwin

package client

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
)

func TestApprovalLinkLostResponseUsesOriginalConnection(t *testing.T) {
	var attempts atomic.Int32
	c, _, _ := connectionClientFixture(t, func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/api/v1/control/approval-links" && attempts.Add(1) == 1 {
				recorded := httptest.NewRecorder()
				next.ServeHTTP(recorded, r)
				if recorded.Code != 200 {
					t.Error("initial issuance failed")
				}
				panic(http.ErrAbortHandler)
			}
			next.ServeHTTP(w, r)
		})
	})
	ctx := t.Context()
	req, err := c.CreateConnection(ctx, api.ConnectionCreateRequest{ID: NewRequestID(), ClientName: "CLI", ChainID: "71"})
	if err != nil {
		t.Fatal(err)
	}
	url, err := c.ApprovalLink(ctx, "connection", req.ID, req.ExpiresAt)
	if err != nil || attempts.Load() != 2 || url == "" {
		t.Fatal("did not recover the approval link", err)
	}
	if again, err := c.ApprovalLink(ctx, "connection", req.ID, req.ExpiresAt); err != nil || again != url {
		t.Fatal("the original link changed")
	}
	if _, err := c.CancelConnection(ctx, req.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := c.ApprovalLink(ctx, "connection", req.ID, req.ExpiresAt); codeOf(t, err) != "approval_unavailable" {
		t.Fatal("expected the original state to win", err)
	}
}

func TestApprovalLinkValidatesReturnedURL(t *testing.T) {
	id := NewRequestID()
	end := time.Now().UTC().Add(time.Minute).Truncate(time.Millisecond)
	stamp := end.Format(time.RFC3339Nano)
	valid := api.Origin + "/?transaction=" + id + "#approval=" + strconv.FormatInt(end.UnixMilli(), 10) + "." + strings.Repeat("a", 64)
	for _, tc := range []struct{ name, url, expires string }{
		{"foreign origin", strings.Replace(valid, api.Origin, "https://example.org", 1), stamp},
		{"different kind", strings.Replace(valid, "?transaction", "?connection", 1), stamp},
		{"different ID", strings.Replace(valid, id, NewRequestID(), 1), stamp},
		{"shifted deadline", strings.Replace(valid, "#approval=", "#approval=1", 1), stamp},
		{"wrong expiry", valid, end.Add(time.Second).Format(time.RFC3339Nano)},
		{"invalid proof", valid + "x", stamp},
		{"unknown fragment field", valid + "&foo=zh", stamp},
		{"duplicate language", valid + "&lang=zh&lang=zh", stamp},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := browserClientFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
				if r.URL.Path != "/api/v1/control/approval-links" {
					return false
				}
				json.NewEncoder(w).Encode(api.ApprovalLinkResponse{URL: tc.url, ExpiresAt: tc.expires})
				return true
			})
			if url, err := c.ApprovalLink(t.Context(), "transaction", id, stamp); url != "" || codeOf(t, err) != "request_failed" {
				t.Fatal("unexpected approval URL accepted")
			}
		})
	}
}
