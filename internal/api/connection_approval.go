package api

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

const approvalPageHeader = "X-Wallet-Bridge-Page"

func (h *handler) serveConnectionExecution(w http.ResponseWriter, r *http.Request, verb, id string, action func(http.ResponseWriter, *http.Request, app.ConnectionActor)) {
	if !method(w, r, verb) {
		return
	}
	target := OpenBrowserRequest{Kind: "connection", ID: id}
	var actor app.ConnectionActor
	if proofs := r.Header.Values(approvalHeader); len(proofs) != 0 {
		if verb != http.MethodGet && !sameOrigin(w, r) {
			return
		}
		page, expires, ok := h.connectionApprovalPage(w, r, target, proofs)
		if !ok {
			return
		}
		actor = page
		if !strings.HasSuffix(r.URL.Path, "/return") {
			ctx, cancel := context.WithDeadline(r.Context(), expires)
			defer cancel()
			r = r.WithContext(ctx)
		}
	} else {
		grant, ok := h.authenticateBrowser(w, r)
		if !ok {
			return
		}
		actor = grant
	}
	if target.validate(w) {
		r.SetPathValue("id", id)
		action(w, r, actor)
	}
}

func (h *handler) verifyApprovalPage(w http.ResponseWriter, r *http.Request, target OpenBrowserRequest, proofs []string) (string, time.Time, bool) {
	expires, ok := h.verifyApproval(w, target, proofs)
	if !ok {
		return "", time.Time{}, false
	}
	keys := r.Header.Values(approvalPageHeader)
	if len(keys) != 1 || !validResourceID(keys[0]) {
		failure(w, http.StatusUnauthorized, "invalid_approval_page", "A private 128-bit page key is required for this execution")
		return "", time.Time{}, false
	}
	mac := hmac.New(sha256.New, h.key)
	mac.Write([]byte("wallet-bridge." + target.Kind + "-page.v1\n" + proofs[0] + "\n" + keys[0]))
	return hex.EncodeToString(mac.Sum(nil)[:16]), expires, true
}

func (h *handler) connectionApprovalPage(w http.ResponseWriter, r *http.Request, target OpenBrowserRequest, proofs []string) (app.ConnectionApprovalPage, time.Time, bool) {
	pageID, expires, ok := h.verifyApprovalPage(w, r, target, proofs)
	if !ok {
		return app.ConnectionApprovalPage{}, time.Time{}, false
	}
	request, err := h.config.Connections.Get(r.Context(), target.ID)
	if err != nil {
		connectionFailure(w, err)
		return app.ConnectionApprovalPage{}, time.Time{}, false
	}
	// A late return can only close the original owner's outstanding wallet call.
	// A matching consent/rejection replay can read back its committed decision.
	route := r.URL.Path
	returning := strings.HasSuffix(route, "/return")
	replay := (strings.HasSuffix(route, "/complete") && request.State == app.ConnectionSucceeded) ||
		(strings.HasSuffix(route, "/reject") && request.State == app.ConnectionRejected)
	active := time.Now().Before(expires) && (request.State == app.ConnectionPending || replay)
	if !request.ExpiresAt.Equal(expires) || (!returning && !active) {
		failure(w, http.StatusGone, "approval_unavailable", "This connection is no longer available for approval")
		return app.ConnectionApprovalPage{}, time.Time{}, false
	}
	return app.ConnectionApprovalPage{ConnectionID: target.ID, PageID: pageID}, expires, true
}
