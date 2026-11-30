package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

// Only one execution can occupy the wallet. The handoff timestamp distinguishes
// a send from an interrupted preparation call on the same transaction.
func recordInterruptedSend(ctx context.Context, tx *sql.Tx, now time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO transaction_results (transaction_id, outcome, tx_hash, reported_at)
SELECT r.id, 'uncertain', '', max(r.handed_off_at, ?)
FROM wallet_executions w JOIN transaction_status r ON r.id = w.transaction_id
WHERE `+executionOccupied+` AND w.phase = 'interrupted_calling' AND r.state = 'awaiting_wallet'`, now.UnixMilli())
	return err
}

// The original scoped sender or any active management grant may release
// the popup wait without knowing the call ID.
func (s *Store) AcknowledgeTransactionInterruption(ctx context.Context, ref app.TransactionReviewRef) (app.TransactionRequest, error) {
	return s.acknowledgeTransactionInterruption(ctx, ref, time.Now)
}

func (s *Store) acknowledgeTransactionInterruption(ctx context.Context, ref app.TransactionReviewRef, clock func() time.Time) (app.TransactionRequest, error) {
	id := ref.TransactionID
	if !validID(id) {
		return app.TransactionRequest{}, app.ErrInvalidTransaction
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return app.TransactionRequest{}, err
	}
	defer tx.Rollback()
	now := clock()
	if err := checkTransactionExecution(ctx, tx, ref, now); err != nil {
		return app.TransactionRequest{}, err
	}
	req, err := scanTransactionRequest(tx.QueryRowContext(ctx, transactionSelect+" WHERE id = ?", id))
	if err != nil {
		return app.TransactionRequest{}, err
	}
	review, err := scanReview(tx.QueryRowContext(ctx, reviewSelect, id))
	if err != nil {
		return app.TransactionRequest{}, err
	}
	if req.HandedOffAt == nil || review == nil || (ref.ApprovalPageID != "" && ref.ApprovalPageID != review.ApprovalPageID) {
		return app.TransactionRequest{}, app.ErrTransactionReviewConflict
	}
	switch review.Phase {
	case app.ExecutionInterruptedCalling:
		_, err = tx.ExecContext(ctx, "UPDATE wallet_executions SET phase = 'finished' WHERE transaction_id = ?", id)
		if err != nil {
			return app.TransactionRequest{}, err
		}
	case app.ExecutionFinished:
		// The user or the wallet already released this request.
	default:
		return app.TransactionRequest{}, app.ErrTransactionReviewConflict
	}
	if err := tx.Commit(); err != nil {
		return app.TransactionRequest{}, err
	}
	return req, nil
}
