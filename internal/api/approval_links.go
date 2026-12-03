package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

const approvalHeader = "X-Wallet-Bridge-Approval"

type ApprovalLinkResponse struct {
	URL       string `json:"url"`
	ExpiresAt string `json:"expiresAt" format:"date-time"`
}

// @Summary Obtain the approval link for one pending request
// @Description Requires the service Bearer. Retries return the same local URL until the original deadline. The fragment is a credential for this request. Deliver the complete URL to the user.
// @Accept json
// @Produce json
// @Security ServiceBearer
// @Param request body OpenBrowserRequest true "Kind and ID of the pending request"
// @Success 200 {object} ApprovalLinkResponse
// @Failure 400,401,403,404,405,410,413,415,500 {object} ErrorResponse
// @Router /control/approval-links [post]
func (h *handler) issueApprovalLink(w http.ResponseWriter, r *http.Request) {
	var target OpenBrowserRequest
	if !decodeBody(w, r, &target, false) || !target.validate(w) {
		return
	}
	expires, language, ok := h.pendingApprovalDeadline(w, r, target)
	if ok {
		writeJSON(w, http.StatusOK, ApprovalLinkResponse{
			URL: target.approvalPageURL(h.approvalToken(target, expires), language), ExpiresAt: timestamp(expires),
		})
	}
}

func (h *handler) pendingApprovalDeadline(w http.ResponseWriter, r *http.Request, target OpenBrowserRequest) (time.Time, string, bool) {
	var language string
	var pending bool
	var expires time.Time
	switch target.Kind {
	case "connection":
		req, err := h.config.Connections.Get(r.Context(), target.ID)
		if err != nil {
			connectionFailure(w, err)
			return time.Time{}, "", false
		}
		language = req.UILanguage
		pending, expires = req.State == app.ConnectionPending, req.ExpiresAt
	case "transaction":
		req, err := h.config.Transactions.GetTransactionRequest(r.Context(), target.ID, time.Now())
		if err != nil {
			transactionFailure(w, err)
			return time.Time{}, "", false
		}
		language = req.UILanguage
		pending, expires = req.State == app.TransactionPending, req.ExpiresAt
	}
	return expires, language, approvalAvailable(w, pending, expires)
}

func (h *handler) approvalToken(target OpenBrowserRequest, expires time.Time) string {
	deadline := strconv.FormatInt(expires.UnixMilli(), 10)
	mac := hmac.New(sha256.New, h.key)
	mac.Write([]byte("wallet-bridge.approval.v1\n" + target.Kind + "\n" + target.ID + "\n" + deadline))
	return deadline + "." + hex.EncodeToString(mac.Sum(nil))
}

// A zero deadline identifies a management-cookie read. A scoped read must also
// match this deadline to the persisted request before returning its contents.
func (h *handler) reviewReadAccess(w http.ResponseWriter, r *http.Request, target OpenBrowserRequest) (time.Time, bool) {
	if !method(w, r, http.MethodGet) {
		return time.Time{}, false
	}
	var expires time.Time
	proofs := r.Header.Values(approvalHeader)
	if len(proofs) == 0 {
		if _, ok := h.authenticateBrowser(w, r); !ok {
			return time.Time{}, false
		}
	} else {
		var ok bool
		expires, ok = h.verifyApproval(w, target, proofs)
		if !ok {
			return time.Time{}, false
		}
		if !approvalAvailable(w, true, expires) {
			return time.Time{}, false
		}
	}
	return expires, target.validate(w) && connectionReadInput(w, r)
}

func (h *handler) verifyApproval(w http.ResponseWriter, target OpenBrowserRequest, proofs []string) (time.Time, bool) {
	if len(proofs) == 1 {
		deadline, _, _ := strings.Cut(proofs[0], ".")
		millis, err := strconv.ParseInt(deadline, 10, 64)
		expires := time.UnixMilli(millis)
		if err == nil && hmac.Equal([]byte(proofs[0]), []byte(h.approvalToken(target, expires))) {
			return expires, true
		}
	}
	failure(w, http.StatusUnauthorized, "invalid_approval_link", "A valid approval link for this request is required")
	return time.Time{}, false
}

func approvalAvailable(w http.ResponseWriter, pending bool, expires time.Time) bool {
	if pending && time.Now().Before(expires) {
		return true
	}
	failure(w, http.StatusGone, "approval_unavailable", "This request is no longer available for approval")
	return false
}
