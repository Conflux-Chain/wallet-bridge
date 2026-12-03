package api

import "net/http"

type OpenBrowserRequest struct {
	Kind string `json:"kind" enums:"connection,transaction"`
	ID   string `json:"id" minLength:"32" maxLength:"32"`
}

func (target OpenBrowserRequest) validate(w http.ResponseWriter) bool {
	if (target.Kind != "connection" && target.Kind != "transaction") || !validResourceID(target.ID) {
		failure(w, http.StatusBadRequest, "bad_request", "Expected a connection or transaction and its original request ID")
		return false
	}
	return true
}

func (target OpenBrowserRequest) pageURL() string {
	return Origin + "/?" + target.Kind + "=" + target.ID
}

// The language hint also localizes loading and expired-link messages before a review can be read.
func (target OpenBrowserRequest) approvalPageURL(proof, language string) string {
	url := target.pageURL() + "#approval=" + proof
	if language == "zh" {
		url += "&lang=zh"
	}
	return url
}

// @Summary Open an approval link in the system default browser
// @Description Opens a fixed local URL for this kind and ID. A supplied approval proof is forwarded only for the original pending request and deadline. Without a proof, opens the locator URL. No management grant or page key is transferred.
// @Accept json
// @Param Origin header string true "Exact local service origin"
// @Param X-Wallet-Bridge-Approval header string false "Original single-request approval proof"
// @Param request body OpenBrowserRequest true "Request from the current approval link"
// @Success 204
// @Failure 400,401,403,404,405,410,413,415,500,503 {object} ErrorResponse
// @Router /browser/open-request [post]
func (h *handler) openBrowserRequest(w http.ResponseWriter, r *http.Request) {
	var request OpenBrowserRequest
	if !decodeBody(w, r, &request, false) || !request.validate(w) {
		return
	}
	url := request.pageURL()
	if proofs := r.Header.Values(approvalHeader); len(proofs) > 0 {
		deadline, ok := h.verifyApproval(w, request, proofs)
		if !ok {
			return
		}
		expires, language, ok := h.pendingApprovalDeadline(w, r, request)
		if !ok {
			return
		}
		if !expires.Equal(deadline) {
			failure(w, http.StatusGone, "approval_unavailable", "The approval deadline no longer matches this request")
			return
		}
		url = request.approvalPageURL(proofs[0], language)
	}
	if h.config.OpenBrowser == nil || h.config.OpenBrowser(url) != nil {
		failure(w, http.StatusServiceUnavailable, "browser_open_failed", "Open the original approval link in your wallet browser")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
