package api

import (
	"strings"

	"github.com/Conflux-Chain/wallet-bridge/internal/app"
)

// The zero value represents the default English UI for legacy requests and clients.
func pageLanguage(language string) string {
	if strings.EqualFold(strings.SplitN(language, "-", 2)[0], "zh") {
		return "zh"
	}
	return ""
}

type ConnectionCreateRequest struct {
	ID         string `json:"id" validate:"required" minlength:"32" maxlength:"32"`
	ClientName string `json:"clientName" validate:"required" example:"Example CLI"`
	UILanguage string `json:"uiLanguage,omitempty"`
	Intent     string `json:"intent,omitempty"`
	ChainID    string `json:"chainId" validate:"required" example:"71"`
	ChainName  string `json:"chainName,omitempty"`
}

type ConnectionResponse struct {
	ID         string `json:"id"`
	ClientName string `json:"clientName"`
	UILanguage string `json:"uiLanguage,omitempty"`
	Intent     string `json:"intent"`
	ChainID    string `json:"chainId" example:"0x47"`
	ChainName  string `json:"chainName,omitempty"`
	State      string `json:"state" enums:"pending,succeeded,rejected,canceled,expired"`
	CreatedAt  string `json:"createdAt" format:"date-time"`
	ExpiresAt  string `json:"expiresAt" format:"date-time"`
	FinishedAt string `json:"finishedAt,omitempty" format:"date-time"`
	SessionID  string `json:"sessionId,omitempty"`
	// Present on scoped browser reads when another request occupies the wallet.
	WalletBusy bool `json:"walletBusy,omitempty"`
}

type WalletResponse struct {
	Kind string `json:"kind" enums:"eip6963,legacy"`
	Name string `json:"name"`
	RDNS string `json:"rdns,omitempty"`
}

func walletResponse(wallet app.WalletDescriptor) WalletResponse {
	return WalletResponse{Kind: string(wallet.Kind), Name: wallet.Name, RDNS: wallet.RDNS}
}

type SessionResponse struct {
	ID                string         `json:"id"`
	ConnectionID      string         `json:"connectionId"`
	Wallet            WalletResponse `json:"wallet"`
	Account           string         `json:"account"`
	ChainID           string         `json:"chainId" example:"0x47"`
	State             string         `json:"state" enums:"active,closed"`
	CreatedAt         string         `json:"createdAt" format:"date-time"`
	IdleTimeoutMillis int64          `json:"idleTimeoutMs" example:"3600000"`
	LastAccessAt      string         `json:"lastAccessAt" format:"date-time"`
	ClosedAt          string         `json:"closedAt,omitempty" format:"date-time"`
}

type ConnectionExecutionRequest struct {
	ID string `json:"id" validate:"required" minlength:"32" maxlength:"32"`
}

type ConnectionExecutionRecoverRequest struct {
	ID         string `json:"id" validate:"required" minlength:"32" maxlength:"32"`
	PreviousID string `json:"previousId" validate:"required" minlength:"32" maxlength:"32"`
}

type ConnectionExecutionResponse struct {
	ConnectionID string `json:"connectionId"`
	ID           string `json:"id"`
	Phase        string `json:"phase" enums:"ready,calling,interrupted_ready,interrupted_calling,finished"`
	LastSeenAt   string `json:"lastSeenAt" format:"date-time"`
	CallID       string `json:"callId,omitempty"`
}

func executionResponse(execution app.ConnectionExecution) ConnectionExecutionResponse {
	return ConnectionExecutionResponse{
		ConnectionID: execution.ConnectionID, ID: execution.ID, Phase: string(execution.Phase),
		LastSeenAt: timestamp(execution.LastSeenAt), CallID: execution.CallID,
	}
}

func connectionResponse(request app.ConnectionRequest) ConnectionResponse {
	result := ConnectionResponse{
		ID: request.ID, ClientName: request.ClientName, Intent: request.Intent, UILanguage: request.UILanguage, ChainID: request.ChainID, ChainName: request.ChainName,
		State: string(request.State), CreatedAt: timestamp(request.CreatedAt), ExpiresAt: timestamp(request.ExpiresAt), SessionID: request.SessionID,
	}
	if request.FinishedAt != nil {
		result.FinishedAt = timestamp(*request.FinishedAt)
	}
	return result
}

func sessionResponse(session app.Session) SessionResponse {
	result := SessionResponse{
		ID: session.ID, ConnectionID: session.ConnectionID, Wallet: walletResponse(session.Wallet),
		Account: session.Account, ChainID: session.ChainID, State: "active", CreatedAt: timestamp(session.CreatedAt), LastAccessAt: timestamp(session.LastAccessAt), IdleTimeoutMillis: session.IdleTimeoutMillis,
	}
	if session.ClosedAt != nil {
		result.State, result.ClosedAt = "closed", timestamp(*session.ClosedAt)
	}
	return result
}
