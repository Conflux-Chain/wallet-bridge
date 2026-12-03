//go:build windows || darwin

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

const approvalLinksPath = "/api/v1/control/approval-links"

func issueTestLink(t *testing.T, f connectionHTTPFixture, target OpenBrowserRequest) (ApprovalLinkResponse, string) {
	t.Helper()
	w := f.request(t, "POST", approvalLinksPath, jsonBody(t, target), controlHeaders(), 200)
	link := responseJSON[ApprovalLinkResponse](t, w)
	u, err := url.Parse(link.URL)
	if err != nil || u.Scheme+"://"+u.Host != Origin || u.Path != "/" || u.RawQuery != target.Kind+"="+target.ID || !strings.HasPrefix(u.Fragment, "approval=") {
		t.Fatal("invalid approval URL")
	}
	proof, _, _ := strings.Cut(strings.TrimPrefix(u.Fragment, "approval="), "&")
	return link, proof
}

func TestApprovalLinkScope(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	session, tx := seedTransactionForBrowser(t, f, time.Now())
	input := connectionHTTPInput(1)
	input.ID = tx.ID // Kind must distinguish a transaction and a connection with the same ID.
	conn := f.create(t, input)
	other := f.create(t, connectionHTTPInput(2))
	connTarget := OpenBrowserRequest{"connection", conn.ID}
	txTarget := OpenBrowserRequest{"transaction", tx.ID}
	connLink, connProof := issueTestLink(t, f, connTarget)
	txLink, txProof := issueTestLink(t, f, txTarget)
	if connProof == txProof || connLink.ExpiresAt != conn.ExpiresAt || txLink.ExpiresAt != timestamp(tx.ExpiresAt) {
		t.Fatal("approval scope or original deadline lost")
	}
	f.database.Close()
	f = newConnectionHTTPFixture(t, f.dir)
	if replay, _ := issueTestLink(t, f, connTarget); replay != connLink {
		t.Fatal("restarting changed the link or its deadline")
	}

	// Two independent HTTP clients carry the same complete link, without a management cookie.
	server := httptest.NewServer(f.handler)
	defer server.Close()
	for range 2 {
		r, err := http.NewRequest("GET", server.URL+browserConnectionPath(conn.ID), nil)
		if err != nil {
			t.Fatal(err)
		}
		r.Host = Address
		r.Header.Set(approvalHeader, connProof)
		client := &http.Client{Timeout: 5 * time.Second}
		resp, err := client.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		var got ConnectionResponse
		err = json.NewDecoder(resp.Body).Decode(&got)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 || len(resp.Cookies()) != 0 || got != conn {
			t.Fatal("fresh client did not receive the original pending connection", err)
		}
	}
	connHeaders := map[string]string{approvalHeader: connProof, "Origin": Origin}
	txHeaders := map[string]string{approvalHeader: txProof, "Origin": Origin}
	txPath := "/api/v1/browser/transactions/" + tx.ID
	page := responseJSON[BrowserTransactionResponse](t, f.request(t, "GET", txPath, "", txHeaders, 200))
	if page.TransactionResponse != transactionResponse(tx) || page.Wallet != walletResponse(session.Wallet) {
		t.Fatal("scoped read lost the frozen transaction or bound wallet")
	}
	if active, err := f.database.GetActiveWalletRequest(t.Context()); err != nil || active != nil {
		t.Fatal("reading claimed the wallet", err)
	}
	if got, err := f.database.GetSession(t.Context(), session.ID); err != nil || !got.LastAccessAt.Equal(tx.CreatedAt) {
		t.Fatal("reading renewed the Session", err)
	}
	for _, path := range []string{txPath, browserConnectionPath(other.ID), "/api/v1/browser/activity", pendingPath, "/api/v1/status"} {
		f.request(t, "GET", path, "", connHeaders, 401)
	}
	f.request(t, "GET", browserConnectionPath(conn.ID), "", txHeaders, 401)
	f.request(t, "GET", browserConnectionPath(conn.ID), "", nil, 401)
	f.request(t, "POST", txPath+"/reject", "{}", txHeaders, 401)
	f.request(t, "POST", approvalLinksPath, jsonBody(t, connTarget), connHeaders, 401)
	cookie, _ := f.exchange(t, f.ticket(t))
	f.request(t, "POST", approvalLinksPath, jsonBody(t, connTarget), browserHeaders(cookie), 401)
	f.request(t, "GET", txPath, "", map[string]string{approvalHeader: txProof, "Origin": "https://example.org"}, 403)
	f.request(t, "GET", txPath, "", map[string]string{approvalHeader: "0." + txProof, "Cookie": cookie.String()}, 401)
	f.request(t, "POST", "/api/v1/connections/"+conn.ID+"/cancel", "", controlHeaders(), 200)
	f.request(t, "GET", browserConnectionPath(conn.ID), "", connHeaders, 410)
	f.request(t, "POST", approvalLinksPath, jsonBody(t, connTarget), controlHeaders(), 410)

	execID := strings.Repeat("a", 32)
	f.reviewCommand(t, cookie, txPath+"/execution", TransactionReviewCommand{Action: app.ClaimReview, ID: execID}, 200)
	send := TransactionSendRequest{ConnectionConsentRequest: ConnectionConsentRequest{ID: execID, Wallet: walletResponse(session.Wallet), Account: session.Account, ChainID: session.ChainID}, CallID: strings.Repeat("c", 32)}
	f.request(t, "POST", txPath+"/send", jsonBody(t, send), browserHeaders(cookie), 200)
	f.request(t, "GET", txPath, "", txHeaders, 410)
	f.request(t, "POST", approvalLinksPath, jsonBody(t, txTarget), controlHeaders(), 410)
}

func TestApprovalLinkDeadline(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	req := seedBrowserRequest(t, f, 3, time.Now().Add(-app.ConnectionRequestLifetime-time.Second))
	target := OpenBrowserRequest{"connection", req.ID}
	f.request(t, "POST", approvalLinksPath, jsonBody(t, target), controlHeaders(), 410)
	// Reconstruct the valid link that could have been issued while this request was pending.
	proof := f.handler.(*handler).approvalToken(target, req.ExpiresAt)
	_, signature, _ := strings.Cut(proof, ".")
	path := browserConnectionPath(req.ID)
	f.request(t, "GET", path, "", map[string]string{approvalHeader: proof}, 410)
	f.request(t, "POST", "/api/v1/browser/open-request", jsonBody(t, target), map[string]string{approvalHeader: proof, "Origin": Origin}, 410)
	f.request(t, "GET", path, "", map[string]string{approvalHeader: "9999999999999." + signature}, 401)
}

func TestOpenScopedApprovalLink(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	input := connectionHTTPInput(1)
	input.UILanguage = "ZH-hans"
	first := f.create(t, input)
	second := f.create(t, connectionHTTPInput(2))
	target := OpenBrowserRequest{"connection", first.ID}
	link, proof := issueTestLink(t, f, target)
	var opened []string
	f.handler.(*handler).config.OpenBrowser = func(url string) error {
		opened = append(opened, url)
		return nil
	}
	const path = "/api/v1/browser/open-request"
	headers := map[string]string{"Origin": Origin, approvalHeader: proof}
	f.request(t, "POST", path, jsonBody(t, target), headers, 204)
	f.request(t, "POST", path, jsonBody(t, OpenBrowserRequest{"connection", second.ID}), headers, 401)
	f.request(t, "POST", path, jsonBody(t, OpenBrowserRequest{"transaction", first.ID}), headers, 401)
	f.request(t, "POST", "/api/v1/connections/"+first.ID+"/cancel", "", controlHeaders(), 200)
	f.request(t, "POST", path, jsonBody(t, target), headers, 410)
	if len(opened) != 1 || opened[0] != link.URL || !strings.HasSuffix(link.URL, "&lang=zh") {
		t.Fatal("expected just the original complete approval link to open")
	}
}
