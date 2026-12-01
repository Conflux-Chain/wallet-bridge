package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

func (h *handler) routeBrowserTransactions(w http.ResponseWriter, r *http.Request) bool {
	path, found := strings.CutPrefix(r.URL.Path, "/api/v1/browser/transactions/")
	if !found {
		return false
	}
	id, resource, nested := strings.Cut(path, "/")
	switch {
	case !nested:
		h.getBrowserTransaction(w, r, id)
	case resource == "reject":
		h.serveTransactionResource(w, r, http.MethodPost, id, h.rejectBrowserTransaction)
	case resource == "cancel":
		h.serveTransactionResource(w, r, http.MethodPost, id, h.cancelBrowserTransaction)
	case resource == "send":
		h.serveTransactionResource(w, r, http.MethodPost, id, h.grantBrowserSend)
	case resource == "result":
		h.serveTransactionResource(w, r, http.MethodPost, id, h.reportBrowserSend)
	case resource == "acknowledge":
		h.serveTransactionResource(w, r, http.MethodPost, id, h.acknowledgeBrowserSend)
	case resource == "execution":
		switch r.Method {
		case http.MethodGet:
			h.serveTransactionResource(w, r, http.MethodGet, id, h.observeTransactionReview)
		case http.MethodPost:
			h.serveTransactionResource(w, r, http.MethodPost, id, h.changeTransactionReview)
		default:
			w.Header().Set("Allow", "GET, POST")
			failure(w, http.StatusMethodNotAllowed, "method_not_allowed", "Unsupported HTTP method")
		}
	default:
		return false
	}
	return true
}

type BrowserTransactionResponse struct {
	TransactionResponse
	Wallet              WalletResponse `json:"wallet"`
	CanReturnUnusedSend bool           `json:"canReturnUnusedSend"`
}

func (h *handler) serveTransactionResource(w http.ResponseWriter, r *http.Request, verb, id string, action func(http.ResponseWriter, *http.Request, app.TransactionReviewRef)) {
	if !method(w, r, verb) {
		return
	}
	target := OpenBrowserRequest{Kind: "transaction", ID: id}
	ref := app.TransactionReviewRef{TransactionID: id}
	if proofs := r.Header.Values(approvalHeader); len(proofs) != 0 {
		if verb != http.MethodGet && !sameOrigin(w, r) {
			return
		}
		pageID, expires, ok := h.verifyApprovalPage(w, r, target, proofs)
		if !ok {
			return
		}
		req, err := h.config.Transactions.GetTransactionRequest(r.Context(), id, time.Now())
		if err != nil {
			transactionFailure(w, err)
			return
		}
		if !expires.Equal(req.ExpiresAt) || (verb == http.MethodGet && (req.State != app.TransactionPending || !time.Now().Before(expires))) {
			failure(w, http.StatusGone, "approval_unavailable", "This transaction is no longer available for approval")
			return
		}
		// Writes check state and ownership under the SQLite lock. The original
		// wallet call may finish after the deadline or after service recovery.
		ref.ApprovalPageID = pageID
	} else {
		grant, ok := h.authenticateBrowser(w, r)
		if !ok {
			return
		}
		ref.BrowserGrantID = grant.ID
	}
	if target.validate(w) {
		r.SetPathValue("id", id)
		action(w, r, ref)
	}
}

// @Summary Read a transaction for browser review
// @Description Returns the frozen transaction and its bound wallet. A management cookie can read the request history. The approval link header reads only its pending request until the original deadline. Reading does not claim the wallet or renew the Session or execution. Accepts no body or query parameters.
// @Produce json
// @Security BrowserCookie
// @Security ApprovalLink
// @Param Origin header string false "Must match the local service if supplied"
// @Param id path string true "32-character lowercase hexadecimal transaction request ID"
// @Success 200 {object} BrowserTransactionResponse
// @Failure 400,401,403,404,405,410,500 {object} ErrorResponse
// @Router /browser/transactions/{id} [get]
func (h *handler) getBrowserTransaction(w http.ResponseWriter, r *http.Request, id string) {
	deadline, ok := h.reviewReadAccess(w, r, OpenBrowserRequest{Kind: "transaction", ID: id})
	if !ok {
		return
	}
	requests := h.config.Transactions
	req, err := requests.GetTransactionRequest(r.Context(), id, time.Now())
	if err != nil {
		transactionFailure(w, err)
		return
	}
	if !deadline.IsZero() && !approvalAvailable(w, req.State == app.TransactionPending && deadline.Equal(req.ExpiresAt), deadline) {
		return
	}
	// A Session's wallet binding is immutable, including after closure.
	session, err := requests.GetSession(r.Context(), req.SessionID)
	if err != nil {
		transactionFailure(w, err)
		return
	}
	writeJSON(w, http.StatusOK, BrowserTransactionResponse{TransactionResponse: transactionResponse(req), Wallet: walletResponse(session.Wallet), CanReturnUnusedSend: true})
}
