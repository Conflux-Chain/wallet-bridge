//go:build windows || darwin

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

func TestScopedTransactionApproval(t *testing.T) {
	f := newConnectionHTTPFixture(t, "")
	s, tx := seedTransactionForBrowser(t, f, time.Now())
	_, proof := issueTestLink(t, f, OpenBrowserRequest{"transaction", tx.ID})
	owner := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("1", 32), "Origin": Origin}
	observer := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("2", 32), "Origin": Origin}
	path := "/api/v1/browser/transactions/" + tx.ID
	exec, prep, call := strings.Repeat("3", 32), strings.Repeat("4", 32), strings.Repeat("5", 32)
	review := func(action app.ReviewAction, callID string, headers map[string]string, status int) {
		t.Helper()
		f.request(t, "POST", path+"/execution", jsonBody(t, TransactionReviewCommand{Action: action, ID: exec, CallID: callID}), headers, status)
	}
	review(app.ClaimReview, "", map[string]string{approvalHeader: proof, approvalPageHeader: owner[approvalPageHeader]}, 403)
	review(app.ClaimReview, "", owner, 200)
	review(app.ClaimReview, "", observer, 409)
	review(app.BeginPreparationCall, prep, owner, 200)
	review(app.ReturnPreparationCall, prep, observer, 409)
	review(app.ReturnPreparationCall, prep, owner, 200)
	input, _ := transactionHTTPInput(s)
	queued := responseJSON[TransactionResponse](t, f.request(t, "POST", transactionsPath, jsonBody(t, input), controlHeaders(), 200))
	reject := "/api/v1/browser/transactions/" + queued.ID + "/reject"
	f.request(t, "POST", reject, "{}", owner, 401)
	_, queuedProof := issueTestLink(t, f, OpenBrowserRequest{"transaction", queued.ID})
	q := map[string]string{approvalHeader: queuedProof, approvalPageHeader: owner[approvalPageHeader], "Origin": Origin}
	if got := responseJSON[TransactionResponse](t, f.request(t, "POST", reject, "{}", q, 200)); got.State != "rejected" {
		t.Fatal("failed to reject queued transaction")
	}
	send := TransactionSendRequest{ConnectionConsentRequest: ConnectionConsentRequest{ID: exec, Wallet: walletResponse(s.Wallet), Account: s.Account, ChainID: s.ChainID}, CallID: call, PreviousCallID: prep}
	body := jsonBody(t, send)
	f.request(t, "POST", path+"/send", body, observer, 409)
	server := httptest.NewServer(f.handler)
	defer server.Close()
	type outcome struct {
		permit TransactionSendPermit
		status int
		err    error
	}
	permits := make(chan outcome, 2)
	start := make(chan struct{})
	for range 2 {
		r, err := http.NewRequestWithContext(t.Context(), "POST", server.URL+path+"/send", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		r.Host = Address
		r.Header.Set("Content-Type", "application/json")
		for key, value := range owner {
			r.Header.Set(key, value)
		}
		go func() {
			<-start
			resp, err := server.Client().Do(r)
			if err != nil {
				permits <- outcome{err: err}
				return
			}
			defer resp.Body.Close()
			var permit TransactionSendPermit
			err = json.NewDecoder(resp.Body).Decode(&permit)
			permits <- outcome{permit, resp.StatusCode, err}
		}()
	}
	close(start)
	count := 0
	for range 2 {
		result := <-permits
		if result.err != nil || result.status != 200 {
			t.Fatal(result.status, result.err)
		}
		permit := result.permit
		if permit.Invoke {
			count++
			if permit.Transaction == nil || *permit.Transaction != TransactionPayload(tx.Transaction) {
				t.Fatal("incorrect frozen payload")
			}
		} else if permit.Transaction != nil {
			t.Fatal("replayed send returned payload")
		}
	}
	if count != 1 {
		t.Fatal("wallet permits", count)
	}
	review(app.HeartbeatReview, "", owner, 200)
	f.database.Close()
	f = newConnectionHTTPFixture(t, f.dir)
	if _, err := f.core.Restore(t.Context()); err != nil {
		t.Fatal(err)
	}
	f.request(t, "POST", path+"/acknowledge", "{}", observer, 409)
	manager, _ := f.exchange(t, f.ticket(t))
	got := responseJSON[TransactionResponse](t, f.request(t, "POST", path+"/acknowledge", "{}", browserHeaders(manager), 200))
	if got.State != "uncertain" {
		t.Fatal("manual release changed broadcast outcome")
	}
	hash := "0x" + strings.Repeat("ab", 32)
	report := jsonBody(t, TransactionWalletReport{ConnectionReturnCallRequest: ConnectionReturnCallRequest{ID: exec, CallID: call}, TxHash: &hash})
	for _, headers := range []map[string]string{observer, browserHeaders(manager)} {
		f.request(t, "POST", path+"/result", report, headers, 409)
	}
	got = responseJSON[TransactionResponse](t, f.request(t, "POST", path+"/result", report, owner, 200))
	if got.TxHash != hash || got.State != "sent" {
		t.Fatal("original sender lost its late hash")
	}
	f.request(t, "GET", "/api/v1/browser/activity", "", owner, 401)
	if replay := responseJSON[TransactionSendPermit](t, f.request(t, "POST", path+"/send", body, owner, 200)); replay.Invoke || replay.Transaction != nil {
		t.Fatal("late hash permitted another send")
	}
}

func TestScopedTransactionAfterDeadline(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := newConnectionHTTPFixture(t, "")
		s, tx := seedTransactionForBrowser(t, f, time.Now())
		_, proof := issueTestLink(t, f, OpenBrowserRequest{"transaction", tx.ID})
		headers := map[string]string{approvalHeader: proof, approvalPageHeader: strings.Repeat("a", 32), "Origin": Origin}
		path := "/api/v1/browser/transactions/" + tx.ID
		exec, call := strings.Repeat("1", 32), strings.Repeat("2", 32)
		claim := jsonBody(t, TransactionReviewCommand{Action: app.ClaimReview, ID: exec})
		f.request(t, "POST", path+"/execution", claim, headers, 200)
		send := TransactionSendRequest{ConnectionConsentRequest: ConnectionConsentRequest{ID: exec, Wallet: walletResponse(s.Wallet), Account: s.Account, ChainID: s.ChainID}, CallID: call}
		f.request(t, "POST", path+"/send", jsonBody(t, send), headers, 200)
		time.Sleep(app.TransactionRequestLifetime + time.Second)
		f.request(t, "GET", path, "", headers, 410)
		f.request(t, "POST", path+"/execution", claim, headers, 409)
		f.request(t, "POST", path+"/reject", "{}", headers, 409)
		ack := responseJSON[TransactionResponse](t, f.request(t, "POST", path+"/acknowledge", "{}", headers, 200))
		if ack.State != "uncertain" {
			t.Fatal(ack.State)
		}
		hash := "0x" + strings.Repeat("cd", 32)
		report := TransactionWalletReport{ConnectionReturnCallRequest: ConnectionReturnCallRequest{ID: exec, CallID: call}, TxHash: &hash}
		got := responseJSON[TransactionResponse](t, f.request(t, "POST", path+"/result", jsonBody(t, report), headers, 200))
		if got.TxHash != hash || got.State != "sent" {
			t.Fatal("expired link lost the original report")
		}
	})
}
