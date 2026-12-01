//go:build windows || darwin

package api

import (
	"strings"
	"testing"
)

func TestConnectionApprovalPageHTTP(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	conn := f.create(t, connectionHTTPInput(1))
	other := f.create(t, connectionHTTPInput(2))
	_, proof := issueTestLink(t, f, OpenBrowserRequest{"connection", conn.ID})
	path := browserConnectionPath(conn.ID) + "/execution"
	owner := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("a", 32), "Origin": Origin}
	observer := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("b", 32), "Origin": Origin}
	exec := ConnectionExecutionRequest{ID: strings.Repeat("c", 32)}
	f.request(t, "POST", path+"/claim", jsonBody(t, exec), map[string]string{approvalHeader: proof, approvalPageHeader: owner[approvalPageHeader]}, 403)
	f.request(t, "POST", path+"/claim", jsonBody(t, exec), map[string]string{approvalHeader: proof, "Origin": Origin}, 401)
	f.request(t, "POST", browserConnectionPath(other.ID)+"/execution/claim", jsonBody(t, exec), owner, 401)
	f.request(t, "POST", path+"/claim", jsonBody(t, exec), owner, 200)
	_, otherProof := issueTestLink(t, f, OpenBrowserRequest{"connection", other.ID})
	otherLink := map[string]string{approvalHeader: otherProof}
	waiting := f.request(t, "GET", browserConnectionPath(other.ID), "", otherLink, 200)
	if !responseJSON[ConnectionResponse](t, waiting).WalletBusy || strings.Contains(waiting.Body.String(), conn.ID) {
		t.Fatal("waiting link must report occupancy without identifying the other request")
	}
	seen := f.request(t, "GET", path, "", observer, 200)
	if strings.Contains(seen.Body.String(), owner[approvalPageHeader]) || strings.Contains(seen.Body.String(), proof) {
		t.Fatal("execution observation revealed credentials")
	}
	f.request(t, "POST", path+"/claim", jsonBody(t, exec), observer, 409)
	f.request(t, "POST", path+"/reject", jsonBody(t, exec), observer, 409)
	call := ConnectionBeginCallRequest{ID: exec.ID, CallID: strings.Repeat("d", 32)}
	for _, want := range []bool{true, false} {
		w := f.request(t, "POST", path+"/begin", jsonBody(t, call), owner, 200)
		if got := responseJSON[ConnectionCallPermitResponse](t, w); got.Invoke != want {
			t.Fatal("wallet handoff replay changed the permit")
		}
	}
	settled := ConnectionReturnCallRequest{ID: exec.ID, CallID: call.CallID}
	f.request(t, "POST", path+"/return", jsonBody(t, settled), observer, 409)
	f.request(t, "POST", path+"/return", jsonBody(t, settled), owner, 200)
	consent := ConnectionConsentRequest{ID: exec.ID, Wallet: WalletResponse{Kind: "eip6963", Name: "Example", RDNS: "example.wallet"}, Account: "0x" + strings.Repeat("ab", 20), ChainID: "71"}
	f.request(t, "POST", path+"/complete", jsonBody(t, consent), observer, 409)
	var session string
	for range 2 {
		w := f.request(t, "POST", path+"/complete", jsonBody(t, consent), owner, 200)
		got := responseJSON[ConnectionResponse](t, w)
		if got.State != "succeeded" || got.SessionID == "" || (session != "" && session != got.SessionID) || w.Header().Get("Set-Cookie") != "" {
			t.Fatal("consent failed to return the same Session")
		}
		session = got.SessionID
	}
	f.request(t, "POST", path+"/reject", jsonBody(t, exec), owner, 410)
	f.request(t, "GET", "/api/v1/sessions/"+session, "", owner, 401)
	f.request(t, "GET", "/api/v1/browser/activity", "", owner, 401)
	waiting = f.request(t, "GET", browserConnectionPath(other.ID), "", otherLink, 200)
	if responseJSON[ConnectionResponse](t, waiting).WalletBusy {
		t.Fatal("wallet still busy after the other connection completed")
	}
	owner[approvalHeader] = otherProof
	otherPath := browserConnectionPath(other.ID) + "/execution"
	otherExec := jsonBody(t, ConnectionExecutionRequest{ID: strings.Repeat("e", 32)})
	f.request(t, "POST", otherPath+"/claim", otherExec, owner, 200)
	got := responseJSON[ConnectionResponse](t, f.request(t, "POST", otherPath+"/reject", otherExec, owner, 200))
	if got.State != "rejected" || got.SessionID != "" {
		t.Fatal("scoped rejection created a Session")
	}
}

func TestConnectionApprovalPageAfterCancel(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	conn := f.create(t, connectionHTTPInput(1))
	_, proof := issueTestLink(t, f, OpenBrowserRequest{"connection", conn.ID})
	path := browserConnectionPath(conn.ID) + "/execution"
	page := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("1", 32), "Origin": Origin}
	id := strings.Repeat("2", 32)
	callID := strings.Repeat("3", 32)
	claim := jsonBody(t, ConnectionExecutionRequest{ID: id})
	returned := jsonBody(t, ConnectionReturnCallRequest{ID: id, CallID: callID})
	f.request(t, "POST", path+"/claim", claim, page, 200)
	f.request(t, "POST", path+"/begin", jsonBody(t, ConnectionBeginCallRequest{ID: id, CallID: callID}), page, 200)
	f.request(t, "POST", "/api/v1/connections/"+conn.ID+"/cancel", "{}", controlHeaders(), 200)
	f.database.Close()
	f = newConnectionHTTPFixture(t, f.dir)
	f.request(t, "POST", path+"/claim", claim, page, 410)
	f.request(t, "POST", path+"/return", returned, map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("4", 32), "Origin": Origin}, 409)
	f.request(t, "POST", path+"/return", returned, page, 200)
	if active, err := f.database.GetActiveWalletRequest(t.Context()); err != nil || active != nil {
		t.Fatal(active, err)
	}
	got := responseJSON[ConnectionResponse](t, f.request(t, "GET", "/api/v1/connections/"+conn.ID, "", controlHeaders(), 200))
	if got.State != "canceled" || got.SessionID != "" {
		t.Fatal("late return changed canceled connection")
	}
}
