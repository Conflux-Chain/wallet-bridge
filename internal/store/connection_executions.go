package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
	"modernc.org/sqlite"

	sqlite3 "modernc.org/sqlite/lib"
)

var _ app.ConnectionExecutionStore = (*Store)(nil)

const executionSelect = `SELECT connection_id, id, coalesce(browser_grant_id, ''), coalesce(approval_page_id, ''),
phase, last_seen_at, call_id FROM wallet_executions`
const executionOccupied = `phase IN ('ready', 'calling', 'interrupted_calling')`

func (s *Store) GetConnectionExecution(ctx context.Context, id string) (app.ConnectionExecution, error) {
	return scanExecution(s.db.QueryRowContext(ctx, executionSelect+" WHERE connection_id = ?", id))
}

func (s *Store) GetActiveWalletRequest(ctx context.Context) (*app.ActiveWalletRequest, error) {
	var result app.ActiveWalletRequest
	err := s.db.QueryRowContext(ctx, `SELECT CASE WHEN connection_id IS NULL THEN 'transaction' ELSE 'connection' END,
COALESCE(connection_id, transaction_id), phase FROM wallet_executions WHERE `+executionOccupied).
		Scan(&result.Kind, &result.ID, &result.Phase)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func (s *Store) ClaimConnectionExecution(ctx context.Context, ref app.ConnectionExecutionRef, now time.Time) (app.ConnectionExecution, error) {
	tx, err := s.beginExecution(ctx, ref, now)
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	defer tx.Rollback()
	request, err := scanConnection(tx.QueryRowContext(ctx, connectionSelect+" WHERE r.id = ?", ref.ConnectionID))
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	current, err := scanExecution(tx.QueryRowContext(ctx, executionSelect+" WHERE connection_id = ?", ref.ConnectionID))
	if err == nil {
		if current.ConnectionExecutionRef == ref && (current.Phase == app.ExecutionReady || current.Phase == app.ExecutionCalling) {
			return commitExecution(tx, current, nil)
		}
		return commitExecution(tx, current, app.ErrConnectionExecutionConflict)
	}
	if !errors.Is(err, app.ErrConnectionExecutionNotFound) {
		return app.ConnectionExecution{}, err
	}
	if !pendingExecutionRequest(request, now) {
		return commitExecution(tx, app.ConnectionExecution{}, app.ErrConnectionConflict)
	}
	if busy, err := connectionSlotBusy(ctx, tx, ref.ConnectionID); err != nil {
		return app.ConnectionExecution{}, err
	} else if busy {
		return commitExecution(tx, app.ConnectionExecution{}, app.ErrWalletBusy)
	}
	current = app.ConnectionExecution{ConnectionExecutionRef: ref, Phase: app.ExecutionReady, LastSeenAt: time.UnixMilli(now.UnixMilli()).UTC()}
	_, err = tx.ExecContext(ctx, `INSERT INTO wallet_executions
(connection_id, id, browser_grant_id, approval_page_id, phase, last_seen_at)
VALUES (?, ?, nullif(?, ''), nullif(?, ''), 'ready', ?)`, ref.ConnectionID, ref.ID, ref.BrowserGrantID, ref.ApprovalPageID, now.UnixMilli())
	if err != nil {
		return app.ConnectionExecution{}, executionWriteError(err, app.ErrConnectionExecutionConflict)
	}
	return commitExecution(tx, current, nil)
}

func (s *Store) TouchConnectionExecution(ctx context.Context, ref app.ConnectionExecutionRef, now time.Time) (app.ConnectionExecution, error) {
	tx, err := s.beginExecution(ctx, ref, now)
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	defer tx.Rollback()
	current, err := scanExecution(tx.QueryRowContext(ctx, executionSelect+" WHERE connection_id = ?", ref.ConnectionID))
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	if current.ConnectionExecutionRef != ref || (current.Phase != app.ExecutionReady && current.Phase != app.ExecutionCalling) {
		return commitExecution(tx, current, app.ErrConnectionExecutionConflict)
	}
	if now.UnixMilli() > current.LastSeenAt.UnixMilli() {
		if _, err := tx.ExecContext(ctx, "UPDATE wallet_executions SET last_seen_at = ? WHERE connection_id = ?", now.UnixMilli(), ref.ConnectionID); err != nil {
			return app.ConnectionExecution{}, err
		}
		current.LastSeenAt = time.UnixMilli(now.UnixMilli()).UTC()
	}
	return commitExecution(tx, current, nil)
}

func (s *Store) InterruptConnectionExecution(ctx context.Context, ref app.ConnectionExecutionRef, now time.Time) (app.ConnectionExecution, error) {
	tx, err := s.beginExecution(ctx, ref, now)
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	defer tx.Rollback()
	current, err := scanExecution(tx.QueryRowContext(ctx, executionSelect+" WHERE connection_id = ?", ref.ConnectionID))
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	if current.ConnectionExecutionRef != ref {
		return commitExecution(tx, current, app.ErrConnectionExecutionConflict)
	}
	phase := current.Phase
	if phase == app.ExecutionReady {
		phase = app.ExecutionInterruptedReady
	} else if phase == app.ExecutionCalling {
		phase = app.ExecutionInterruptedCalling
	}
	if phase != current.Phase {
		if _, err := tx.ExecContext(ctx, "UPDATE wallet_executions SET phase = ? WHERE connection_id = ?", phase, ref.ConnectionID); err != nil {
			return app.ConnectionExecution{}, err
		}
		current.Phase = phase
	}
	return commitExecution(tx, current, nil)
}

func (s *Store) RecoverConnectionExecution(ctx context.Context, previousID string, ref app.ConnectionExecutionRef, now time.Time) (app.ConnectionExecution, error) {
	if !validID(previousID) || previousID == ref.ID {
		return app.ConnectionExecution{}, app.ErrInvalidConnectionExecution
	}
	tx, err := s.beginExecution(ctx, ref, now)
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	defer tx.Rollback()
	current, err := scanExecution(tx.QueryRowContext(ctx, executionSelect+" WHERE connection_id = ?", ref.ConnectionID))
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	if current.ConnectionExecutionRef == ref {
		// A lost recovery response is read back without renewing liveness.
		return commitExecution(tx, current, nil)
	}
	if current.ID != previousID {
		return commitExecution(tx, current, app.ErrConnectionExecutionConflict)
	}
	request, err := scanConnection(tx.QueryRowContext(ctx, connectionSelect+" WHERE r.id = ?", ref.ConnectionID))
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	if now.Before(request.CreatedAt) {
		return app.ConnectionExecution{}, app.ErrInvalidConnectionExecution
	}
	if !pendingExecutionRequest(request, now) {
		// Explicit user recovery can clear an outstanding wallet wait, but must
		// never turn a terminal connection into a new execution or Session.
		if ref.ApprovalPageID != "" {
			return commitExecution(tx, current, app.ErrConnectionConflict)
		}
		if _, err := tx.ExecContext(ctx, "UPDATE wallet_executions SET phase = 'finished' WHERE connection_id = ?", ref.ConnectionID); err != nil {
			return app.ConnectionExecution{}, err
		}
		current.Phase = app.ExecutionFinished
		return commitExecution(tx, current, nil)
	}
	if current.Phase != app.ExecutionInterruptedReady && current.Phase != app.ExecutionInterruptedCalling {
		return commitExecution(tx, current, app.ErrConnectionExecutionConflict)
	}
	if busy, err := connectionSlotBusy(ctx, tx, ref.ConnectionID); err != nil {
		return app.ConnectionExecution{}, err
	} else if busy {
		return commitExecution(tx, app.ConnectionExecution{}, app.ErrWalletBusy)
	}
	seen := now.UnixMilli()
	if seen < current.LastSeenAt.UnixMilli() {
		seen = current.LastSeenAt.UnixMilli()
	}
	_, err = tx.ExecContext(ctx, `UPDATE wallet_executions
SET id = ?, browser_grant_id = nullif(?, ''), approval_page_id = nullif(?, ''), phase = 'ready', last_seen_at = ?, call_id = NULL
WHERE connection_id = ?`, ref.ID, ref.BrowserGrantID, ref.ApprovalPageID, seen, ref.ConnectionID)
	if err != nil {
		return app.ConnectionExecution{}, executionWriteError(err, app.ErrConnectionExecutionConflict)
	}
	current = app.ConnectionExecution{ConnectionExecutionRef: ref, Phase: app.ExecutionReady, LastSeenAt: time.UnixMilli(seen).UTC()}
	return commitExecution(tx, current, nil)
}

func (s *Store) beginExecution(ctx context.Context, ref app.ConnectionExecutionRef, now time.Time) (*sql.Tx, error) {
	if !validID(ref.ConnectionID) || !validID(ref.ID) || !validTime(now) {
		return nil, app.ErrInvalidConnectionExecution
	}
	manager := ref.ApprovalPageID == "" && validID(ref.BrowserGrantID)
	page := ref.BrowserGrantID == "" && validID(ref.ApprovalPageID)
	if !manager && !page {
		return nil, app.ErrInvalidConnectionExecution
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	if manager {
		err = requireActiveGrant(ctx, tx, ref.BrowserGrantID, now)
	}
	if err == nil {
		_, err = maintainWalletExecutions(ctx, tx, now, false)
	}
	if err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

func checkWalletExecution(ctx context.Context, tx *sql.Tx, grantID string, now time.Time) error {
	if err := requireActiveGrant(ctx, tx, grantID, now); err != nil {
		return err
	}
	_, err := maintainWalletExecutions(ctx, tx, now, false)
	return err
}

func requireActiveGrant(ctx context.Context, tx *sql.Tx, grantID string, now time.Time) error {
	var active bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM browser_grants
WHERE id = ? AND revoked_at IS NULL AND issued_at <= ? AND expires_at > ?)`, grantID, now.UnixMilli(), now.UnixMilli()).Scan(&active)
	if err != nil {
		return err
	}
	if !active {
		return app.ErrInvalidBrowserCredential
	}
	return nil
}

func connectionSlotBusy(ctx context.Context, tx *sql.Tx, connectionID string) (bool, error) {
	var busy bool
	// IS NOT includes transaction-owned rows, whose connection_id is NULL.
	err := tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM wallet_executions WHERE "+executionOccupied+" AND connection_id IS NOT ?)", connectionID).Scan(&busy)
	return busy, err
}

func pendingExecutionRequest(r app.ConnectionRequest, now time.Time) bool {
	return r.State == app.ConnectionPending && !now.Before(r.CreatedAt) && now.Before(r.ExpiresAt)
}

func commitExecution(tx *sql.Tx, result app.ConnectionExecution, decision error) (app.ConnectionExecution, error) {
	if err := tx.Commit(); err != nil {
		return app.ConnectionExecution{}, err
	}
	return result, decision
}

func executionWriteError(err, conflict error) error {
	var failure *sqlite.Error
	if errors.As(err, &failure) && (failure.Code() == sqlite3.SQLITE_CONSTRAINT_UNIQUE || failure.Code() == sqlite3.SQLITE_CONSTRAINT_PRIMARYKEY) {
		return conflict
	}
	return err
}

func scanExecution(row interface{ Scan(...any) error }) (app.ConnectionExecution, error) {
	var result app.ConnectionExecution
	var seen int64
	var call sql.NullString
	err := row.Scan(&result.ConnectionID, &result.ID, &result.BrowserGrantID, &result.ApprovalPageID, &result.Phase, &seen, &call)
	if errors.Is(err, sql.ErrNoRows) {
		return app.ConnectionExecution{}, app.ErrConnectionExecutionNotFound
	}
	if err != nil {
		return app.ConnectionExecution{}, err
	}
	result.LastSeenAt, result.CallID = time.UnixMilli(seen).UTC(), call.String
	return result, nil
}
