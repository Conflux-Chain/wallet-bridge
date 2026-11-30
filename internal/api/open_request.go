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

// @Summary Open an approval link in the system default browser
// @Description Accepts only a request kind and ID. The service constructs a fixed local URL. No management grant is needed or transferred. The destination page checks its own authorization.
// @Accept json
// @Param Origin header string true "Exact local service origin"
// @Param request body OpenBrowserRequest true "Request from the current approval link"
// @Success 204
// @Failure 400,403,405,413,415,503 {object} ErrorResponse
// @Router /browser/open-request [post]
func (h *handler) openBrowserRequest(w http.ResponseWriter, r *http.Request) {
	var request OpenBrowserRequest
	if !decodeBody(w, r, &request, false) || !request.validate(w) {
		return
	}
	if h.config.OpenBrowser == nil || h.config.OpenBrowser(request.pageURL()) != nil {
		failure(w, http.StatusServiceUnavailable, "browser_open_failed", "Open the original approval link in your wallet browser")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
