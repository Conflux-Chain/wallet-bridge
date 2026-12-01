package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

const reviewSelect = `SELECT transaction_id, id, coalesce(browser_grant_id, ''), coalesce(approval_page_id, ''), phase, last_seen_at, coalesce(call_id, '')
FROM wallet_executions WHERE transaction_id = ?`

func requireTransactionActor(ctx context.Context, tx *sql.Tx, ref app.TransactionReviewRef, now time.Time) error {
	switch {
	case ref.ApprovalPageID == "" && validID(ref.BrowserGrantID):
		return requireActiveGrant(ctx, tx, ref.BrowserGrantID, now)
	case ref.BrowserGrantID == "" && validID(ref.ApprovalPageID):
		// The adapter has verified this page's proof for ref.TransactionID.
		return nil
	default:
		return app.ErrInvalidTransaction
	}
}

func checkTransactionExecution(ctx context.Context, tx *sql.Tx, ref app.TransactionReviewRef, now time.Time) error {
	if err := requireTransactionActor(ctx, tx, ref, now); err != nil {
		return err
	}
	_, err := maintainWalletExecutions(ctx, tx, now, false)
	return err
}

func (s *Store) GetTransactionReview(ctx context.Context, id string) (*app.TransactionReview, error) {
	return scanReview(s.db.QueryRowContext(ctx, reviewSelect, id))
}

func (s *Store) ObserveTransactionReview(ctx context.Context, id string) (app.TransactionReviewStatus, error) {
	var status app.TransactionReviewStatus
	err := s.db.QueryRowContext(ctx, `SELECT coalesce(w.phase, 'unclaimed'),
CASE WHEN r.handed_off_at IS NULL AND w.phase IN ('interrupted_ready', 'interrupted_calling') THEN w.id ELSE '' END
FROM transaction_requests r LEFT JOIN wallet_executions w ON w.transaction_id = r.id
WHERE r.id = ?`, id).Scan(&status.Phase, &status.RecoverFromID)
	if errors.Is(err, sql.ErrNoRows) {
		return app.TransactionReviewStatus{}, app.ErrTransactionRequestNotFound
	}
	return status, err
}

func scanReview(row *sql.Row) (*app.TransactionReview, error) {
	var review app.TransactionReview
	var seen int64
	err := row.Scan(&review.TransactionID, &review.ID, &review.BrowserGrantID, &review.ApprovalPageID, &review.Phase, &seen, &review.CallID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	review.LastSeenAt = time.UnixMilli(seen).UTC()
	return &review, nil
}

// ApplyTransactionReview coordinates review and can accept an unused send
// permit. Only GrantTransactionSend can authorize sending a transaction.
func (s *Store) ApplyTransactionReview(ctx context.Context, ref app.TransactionReviewRef, cmd app.ReviewCommand) (app.ReviewResult, error) {
	return s.applyTransactionReview(ctx, ref, cmd, time.Now)
}

func (s *Store) applyTransactionReview(ctx context.Context, ref app.TransactionReviewRef, cmd app.ReviewCommand, clock func() time.Time) (app.ReviewResult, error) {
	if !validID(ref.TransactionID) || !validID(ref.ID) || !validReviewCommand(ref, cmd) {
		return app.ReviewResult{}, app.ErrInvalidTransaction
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return app.ReviewResult{}, err
	}
	defer tx.Rollback()
	// The approval or browser grant can expire while waiting for the write lock.
	now := clock()
	if !validTime(now) {
		return app.ReviewResult{}, app.ErrInvalidTransaction
	}
	if err := checkTransactionExecution(ctx, tx, ref, now); err != nil {
		return app.ReviewResult{}, err
	}
	req, err := transactionStatusInTx(ctx, tx, ref.TransactionID, now, false)
	if err != nil {
		return app.ReviewResult{}, err
	}
	current, err := scanReview(tx.QueryRowContext(ctx, reviewSelect, ref.TransactionID))
	if err != nil {
		return app.ReviewResult{}, err
	}
	var before app.TransactionReview
	if current != nil {
		before = *current
	}
	if cmd.Action == app.ReturnUnusedSend {
		result, err := returnUnusedSend(ctx, tx, ref, cmd.CallID, req, before, now)
		if err != nil {
			return app.ReviewResult{}, err
		}
		return result, tx.Commit()
	}
	result, decision := decideReview(before, ref, cmd, req, now.UTC().Truncate(time.Millisecond))
	if decision == nil && result.Review != before {
		decision = saveReview(ctx, tx, before.ID, result.Review)
		if decision != nil && !errors.Is(decision, app.ErrWalletBusy) {
			return app.ReviewResult{}, decision
		}
		if decision == nil && req.HandedOffAt != nil && result.Review.Phase == app.ExecutionInterruptedCalling {
			if err := recordInterruptedSend(ctx, tx, now); err != nil {
				return app.ReviewResult{}, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return app.ReviewResult{}, err
	}
	if decision != nil {
		return app.ReviewResult{}, decision
	}
	return result, nil
}

func saveReview(ctx context.Context, tx *sql.Tx, previousID string, next app.TransactionReview) error {
	if next.ID != previousID {
		var busy bool
		err := tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM wallet_executions WHERE "+executionOccupied+" AND transaction_id IS NOT ?)", next.TransactionID).Scan(&busy)
		if err != nil {
			return err
		}
		if busy {
			return app.ErrWalletBusy
		}
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO wallet_executions
(transaction_id, id, browser_grant_id, approval_page_id, phase, last_seen_at, call_id) VALUES (?, ?, nullif(?, ''), nullif(?, ''), ?, ?, nullif(?, ''))
ON CONFLICT (transaction_id) DO UPDATE SET id=excluded.id, browser_grant_id=excluded.browser_grant_id, approval_page_id=excluded.approval_page_id,
phase=excluded.phase, last_seen_at=excluded.last_seen_at, call_id=excluded.call_id`,
		next.TransactionID, next.ID, next.BrowserGrantID, next.ApprovalPageID, next.Phase, next.LastSeenAt.UnixMilli(), next.CallID)
	return executionWriteError(err, app.ErrTransactionReviewConflict)
}

func validReviewCommand(ref app.TransactionReviewRef, cmd app.ReviewCommand) bool {
	switch cmd.Action {
	case app.RecoverReview:
		return validID(cmd.PreviousID) && cmd.PreviousID != ref.ID && cmd.CallID == ""
	case app.BeginPreparationCall:
		return validID(cmd.CallID) && (cmd.PreviousID == "" || validID(cmd.PreviousID)) && cmd.CallID != cmd.PreviousID
	case app.ReturnPreparationCall, app.ReturnUnusedSend:
		return validID(cmd.CallID) && cmd.PreviousID == ""
	case app.ClaimReview, app.HeartbeatReview, app.InterruptReview:
		return cmd.PreviousID == "" && cmd.CallID == ""
	default:
		return false
	}
}

func decideReview(current app.TransactionReview, ref app.TransactionReviewRef, cmd app.ReviewCommand, req app.TransactionRequest, now time.Time) (app.ReviewResult, error) {
	if now.Before(req.CreatedAt) {
		return app.ReviewResult{}, app.ErrInvalidTransaction
	}
	pending := req.State == app.TransactionPending
	// After handoff, only liveness belongs to the review API. The send result or
	// its explicit acknowledgment owns release of the outstanding wallet call.
	if req.HandedOffAt != nil && cmd.Action != app.HeartbeatReview && cmd.Action != app.InterruptReview {
		return app.ReviewResult{}, app.ErrTransactionReviewConflict
	}
	owner := current.TransactionReviewRef == ref
	live := current.Phase == app.ExecutionReady || current.Phase == app.ExecutionCalling
	create := func() app.ReviewResult {
		seen := now
		if current.LastSeenAt.After(seen) {
			seen = current.LastSeenAt
		}
		return app.ReviewResult{Review: app.TransactionReview{TransactionReviewRef: ref, Phase: app.ExecutionReady, LastSeenAt: seen}}
	}
	switch cmd.Action {
	case app.ClaimReview:
		if current.ID == "" && pending {
			return create(), nil
		}
		if !owner || !pending || !live {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
	case app.RecoverReview:
		if owner {
			break // Recovery response was lost. Return the durable phase.
		}
		if current.ID != cmd.PreviousID {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		if !pending {
			if ref.ApprovalPageID != "" && ref.ApprovalPageID != current.ApprovalPageID {
				return app.ReviewResult{}, app.ErrTransactionReviewConflict
			}
			current.Phase = app.ExecutionFinished
			break
		}
		if current.Phase != app.ExecutionInterruptedReady && current.Phase != app.ExecutionInterruptedCalling {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		return create(), nil
	default:
		if !owner {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		return advanceOwnedReview(current, cmd, req.State, now)
	}
	return app.ReviewResult{Review: current}, nil
}

func advanceOwnedReview(review app.TransactionReview, cmd app.ReviewCommand, state app.TransactionState, now time.Time) (app.ReviewResult, error) {
	switch cmd.Action {
	case app.HeartbeatReview:
		if (state != app.TransactionPending && state != app.TransactionAwaitingWallet) || (review.Phase != app.ExecutionReady && review.Phase != app.ExecutionCalling) {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		if now.After(review.LastSeenAt) {
			review.LastSeenAt = now
		}
	case app.InterruptReview:
		switch review.Phase {
		case app.ExecutionReady:
			review.Phase = app.ExecutionInterruptedReady
		case app.ExecutionCalling:
			review.Phase = app.ExecutionInterruptedCalling
		}
	case app.BeginPreparationCall:
		if review.CallID == cmd.CallID {
			break
		}
		if state != app.TransactionPending || review.Phase != app.ExecutionReady || review.CallID != cmd.PreviousID {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		review.CallID, review.Phase = cmd.CallID, app.ExecutionCalling
		return app.ReviewResult{Review: review, Invoke: true}, nil
	case app.ReturnPreparationCall:
		if review.CallID != cmd.CallID {
			return app.ReviewResult{}, app.ErrTransactionReviewConflict
		}
		switch review.Phase {
		case app.ExecutionCalling:
			review.Phase = app.ExecutionReady
		case app.ExecutionInterruptedCalling:
			review.Phase = app.ExecutionInterruptedReady
			if state != app.TransactionPending {
				review.Phase = app.ExecutionFinished
			}
		}
	}
	return app.ReviewResult{Review: review}, nil
}
