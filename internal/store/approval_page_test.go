//go:build windows || darwin

package store

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

func TestApprovalPageConnectionDecision(t *testing.T) {
	ctx := t.Context()
	dir := filepath.Join(t.TempDir(), "data")
	first, second := openTestStore(t, dir), openTestStore(t, dir)
	req := createPendingConnection(t, first, 1)
	now := req.CreatedAt.Add(time.Second)
	// Even knowledge of the active execution ID must not let the other page decide.
	page := app.ConnectionExecutionRef{ConnectionID: req.ID, ID: strings.Repeat("a", 32), ApprovalPageID: strings.Repeat("b", 32)}
	other := page
	other.ApprovalPageID = strings.Repeat("c", 32)
	type outcome struct {
		ref app.ConnectionExecutionRef
		err error
	}
	claims := make(chan outcome, 2)
	start := make(chan struct{})
	for store, ref := range map[*Store]app.ConnectionExecutionRef{first: page, second: other} {
		go func() {
			<-start
			_, err := store.ClaimConnectionExecution(ctx, ref, now)
			claims <- outcome{ref, err}
		}()
	}
	close(start)
	winner, loser := <-claims, <-claims
	if winner.err != nil {
		winner, loser = loser, winner
	}
	if winner.err != nil || !errors.Is(loser.err, app.ErrConnectionExecutionConflict) {
		t.Fatal(winner.err, loser.err)
	}
	if _, err := second.RejectConnectionExecution(ctx, loser.ref, now); !errors.Is(err, app.ErrConnectionExecutionConflict) {
		t.Fatal("other page rejected the connection", err)
	}
	first.Close()
	first = openTestStore(t, dir)
	decision, err := first.CompleteConnectionExecution(ctx, winner.ref, completionFixture(req), now)
	if err != nil || decision.State != app.ConnectionSucceeded {
		t.Fatal(decision, err)
	}
	if replay, err := second.CompleteConnectionExecution(ctx, winner.ref, completionFixture(req), now); err != nil || replay.SessionID != decision.SessionID {
		t.Fatal("lost-response retry changed the Session", err)
	}
	assertSessionCount(t, first, req.ID, 1)
	if grants, err := first.ListBrowserGrants(ctx); err != nil || len(grants) != 0 {
		t.Fatal("scoped execution created a management grant", err)
	}
}

func TestTransactionApprovalOwnerMigration(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	old := openConnectionSchema(t, dir, 13)
	req := seedMigrationConnection(t, old, 1)
	at := req.CreatedAt.Add(time.Second)
	ref := app.ConnectionExecutionRef{ConnectionID: req.ID, ID: strings.Repeat("a", 32), ApprovalPageID: strings.Repeat("b", 32)}
	call := app.ConnectionCallRef{ConnectionExecutionRef: ref, CallID: strings.Repeat("c", 32)}
	if _, err := old.db.Exec(`INSERT INTO wallet_executions (connection_id, id, approval_page_id, phase, last_seen_at, call_id)
VALUES (?, ?, ?, 'calling', ?, ?)`, req.ID, ref.ID, ref.ApprovalPageID, at.UnixMilli(), call.CallID); err != nil {
		t.Fatal(err)
	}
	old.Close()
	s := openTestStore(t, dir)
	got, err := s.GetConnectionExecution(t.Context(), req.ID)
	if err != nil || got.ConnectionExecutionRef != ref || got.CallID != call.CallID || got.Phase != app.ExecutionCalling {
		t.Fatal("migration lost active scoped connection", got, err)
	}
	if _, err := s.ReturnConnectionCall(t.Context(), call, at); err != nil {
		t.Fatal("original page lost ownership", err)
	}
}

func TestApprovalPageConnectionLateReturn(t *testing.T) {
	ctx := t.Context()
	s := openTestStore(t, filepath.Join(t.TempDir(), "data"))
	req := createPendingConnection(t, s, 1)
	ref := app.ConnectionExecutionRef{ConnectionID: req.ID, ID: strings.Repeat("1", 32), ApprovalPageID: strings.Repeat("2", 32)}
	now := req.CreatedAt.Add(time.Second)
	claimExecution(t, s, ref, now)
	call := app.ConnectionCallRef{ConnectionExecutionRef: ref, CallID: strings.Repeat("3", 32)}
	if result, err := s.BeginConnectionCall(ctx, call, "", now); err != nil || !result.Invoke {
		t.Fatal(result, err)
	}
	if _, err := s.MaintainConnectionState(ctx, req.ExpiresAt, true); err != nil {
		t.Fatal(err)
	}
	if active, err := s.GetActiveWalletRequest(ctx); err != nil || active == nil || active.Phase != app.ExecutionInterruptedCalling {
		t.Fatal(active, err)
	}
	wrong := call
	wrong.ApprovalPageID = strings.Repeat("4", 32)
	if _, err := s.ReturnConnectionCall(ctx, wrong, req.ExpiresAt); !errors.Is(err, app.ErrConnectionExecutionConflict) {
		t.Fatal("other page released the popup", err)
	}
	if got, err := s.ReturnConnectionCall(ctx, call, req.ExpiresAt); err != nil || got.Phase != app.ExecutionFinished {
		t.Fatal(got, err)
	}
	if _, err := s.CompleteConnectionExecution(ctx, ref, completionFixture(req), req.ExpiresAt); err == nil {
		t.Fatal("expired page created a Session")
	}
	if active, err := s.GetActiveWalletRequest(ctx); err != nil || active != nil {
		t.Fatal(active, err)
	}
	assertSessionCount(t, s, req.ID, 0)
}
