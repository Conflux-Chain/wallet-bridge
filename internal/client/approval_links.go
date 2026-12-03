package client

import (
	"context"
	"encoding/json/v2"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
)

const (
	approvalCapability        = "browser.approval-link.read"
	connectionPageCapability  = "browser.approval-link.connection-page"
	transactionPageCapability = "browser.approval-link.transaction-page"
)

func (c *Client) EnsureApprovalPage(ctx context.Context, kind string, localized bool) error {
	status, err := c.Ensure(ctx)
	if err != nil {
		return err
	}
	if status.Info == nil || !slices.Contains(status.Info.Capabilities, approvalCapability) ||
		!slices.Contains(status.Info.Capabilities, "browser.approval-link."+kind+"-page") {
		return &Error{Code: "incompatible_service", Message: "Use a matching Wallet Bridge service with single-request approval pages"}
	}
	if localized && !slices.Contains(status.Info.Capabilities, "browser.request-language") {
		return &Error{Code: "incompatible_service", Message: "Use a matching Wallet Bridge service with bilingual approval pages"}
	}
	return nil
}

// ApprovalLink returns the original request's copyable URL. Issuance is idempotent.
func (c *Client) ApprovalLink(ctx context.Context, kind, id, expiresAt string) (string, error) {
	if (kind != "connection" && kind != "transaction") || !validHex(id, 16) {
		return "", &Error{Code: "bad_request", Message: "Supply the original connection or transaction ID"}
	}
	body, err := json.Marshal(api.OpenBrowserRequest{Kind: kind, ID: id})
	if err != nil {
		return "", err
	}
	pageCapability := connectionPageCapability
	if kind == "transaction" {
		pageCapability = transactionPageCapability
	}
	request := func() ([]byte, error) {
		return c.lifecycleRequest(ctx, pageCapability, id, http.MethodPost, "/api/v1/control/approval-links", body)
	}
	data, err := request()
	var failure *Error
	if ctx.Err() == nil && errors.As(err, &failure) && failure.Code == "request_failed" {
		data, err = request()
	}
	if err != nil {
		return "", err
	}
	var link api.ApprovalLinkResponse
	deadline, err := time.Parse(time.RFC3339Nano, expiresAt)
	prefix := api.Origin + "/?" + kind + "=" + id + "#approval=" + strconv.FormatInt(deadline.UnixMilli(), 10) + "."
	if err != nil || json.Unmarshal(data, &link) != nil || link.ExpiresAt != expiresAt ||
		!strings.HasPrefix(link.URL, prefix) || !validHex(strings.TrimSuffix(strings.TrimPrefix(link.URL, prefix), "&lang=zh"), 32) {
		return "", &Error{Code: "request_failed", Message: "The approval link does not match the original request and deadline"}
	}
	if !time.Now().Before(deadline) {
		return "", &Error{Code: "approval_unavailable", Message: "The request is no longer pending approval"}
	}
	return link.URL, nil
}
