package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/client"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type transactionInput[T any] struct {
	requestLookup
	sessionLookup
	UILanguage  string `json:"uiLanguage,omitempty" jsonschema:"Approval page language. Use zh for a Chinese request and en for all other languages."`
	Intent      string `json:"intent,omitempty" jsonschema:"Optional user-stated purpose in the approval page language. Omit when unknown. Do not infer the effects of unrecognized calldata."`
	Transaction T      `json:"transaction" jsonschema:"Raw EVM fields. Quantities use decimal or 0x hexadecimal strings in smallest units. Omit fees for wallet estimation, or supply gasPrice or both EIP-1559 fee fields. Nonce, explicit type and contract deployment are unsupported."`
}

type transactionResult struct {
	api.TransactionResponse
	Kind        string `json:"kind"`
	URL         string `json:"url,omitempty" jsonschema:"Approval link while the transaction is pending."`
	ExplorerURL string `json:"explorerUrl,omitempty" jsonschema:"Block explorer link for a sent transaction on a known network."`
}

// Bridge stores validated hashes and canonical hexadecimal chain IDs.
var transactionExplorers = map[string]string{
	"0x406":    "https://evm.confluxscan.org/tx/",
	"0x47":     "https://evmtestnet.confluxscan.org/tx/",
	"0x1":      "https://etherscan.io/tx/",
	"0xaa36a7": "https://sepolia.etherscan.io/tx/",
	"0xa":      "https://optimistic.etherscan.io/tx/",
	"0x38":     "https://bscscan.com/tx/",
	"0x89":     "https://polygonscan.com/tx/",
	"0x2105":   "https://basescan.org/tx/",
	"0xa4b1":   "https://arbiscan.io/tx/",
}

const receiptGuidance = "Show Sent and the full hash immediately, linking it to explorerUrl when supplied. " +
	"If this conversation has a read-only receipt tool for this chain, use it automatically, up to three checks a few seconds apart. " +
	"Verify the chain ID and transaction hash. For a mined receipt, report execution succeeded for status 0x1 or execution failed for 0x0 and stop. " +
	"If no receipt has appeared by then, the tool is unavailable, or the result cannot be verified, report on-chain outcome pending and keep the hash for later lookup."

func (t walletTools) createTransaction(ctx context.Context, req *sdk.CallToolRequest, in transactionInput[map[string]json.RawMessage]) (*sdk.CallToolResult, transactionResult, error) {
	if !t.uiEmbedded {
		return nil, transactionResult{}, errors.New("ui_unavailable: use a build with the embedded transaction review page")
	}
	name, err := callerName(req)
	if err != nil {
		return nil, transactionResult{}, err
	}
	c, err := client.New(t.dataDir)
	if err != nil {
		return nil, transactionResult{}, err
	}
	if err := c.EnsureApprovalPage(ctx, "transaction", in.UILanguage != ""); err != nil {
		return nil, transactionResult{}, err
	}
	r, err := c.CreateTransaction(ctx, api.TransactionCreateRequest{
		ID: in.RequestID, SessionID: in.SessionID, ClientName: name, Intent: in.Intent, UILanguage: in.UILanguage, Transaction: in.Transaction,
	})
	return transactionReceipt(ctx, c, r, err, false)
}

func (t walletTools) getTransaction(ctx context.Context, _ *sdk.CallToolRequest, in approvalLookup) (*sdk.CallToolResult, transactionResult, error) {
	c, err := t.readyClient(ctx)
	if err != nil {
		return nil, transactionResult{}, err
	}
	r, err := c.GetTransaction(ctx, in.RequestID)
	return transactionReceipt(ctx, c, r, err, in.CopyLink)
}

func (t walletTools) cancelTransaction(ctx context.Context, _ *sdk.CallToolRequest, in requestLookup) (*sdk.CallToolResult, transactionResult, error) {
	c, err := t.readyClient(ctx)
	if err != nil {
		return nil, transactionResult{}, err
	}
	r, err := c.CancelTransaction(ctx, in.RequestID)
	return transactionReceipt(ctx, c, r, err, false)
}

func transactionReceipt(ctx context.Context, c *client.Client, r api.TransactionResponse, err error, copyLink bool) (*sdk.CallToolResult, transactionResult, error) {
	var approvalURL string
	if err == nil && r.State == "pending" {
		approvalURL, err = c.ApprovalLink(ctx, "transaction", r.ID, r.ExpiresAt)
		var failure *client.Error
		if errors.As(err, &failure) && failure.Code == "approval_unavailable" {
			r, err = c.GetTransaction(ctx, r.ID)
			if err == nil && r.State == "pending" {
				err = failure
			}
		}
	}
	if err != nil {
		return nil, transactionResult{}, err
	}
	text := fmt.Sprintf("Transaction %s (%s), chain %s.", r.ID, r.State, r.Transaction.ChainID)
	if approvalURL != "" {
		text = approvalPrompt("Review transaction", approvalURL, copyLink)
	}
	result := transactionResult{TransactionResponse: r, Kind: "transaction", URL: approvalURL}
	switch r.State {
	case "awaiting_wallet":
		text += "\nThe wallet is processing the send. Wait for its response and check this request again."
	case "uncertain":
		text += "\nThe transaction may have been broadcast. End automatic waiting. Use get_transaction later with this request ID to check for a late hash. Do not resend."
	case "sent":
		if base := transactionExplorers[r.Transaction.ChainID]; base != "" {
			result.ExplorerURL = base + r.TxHash
		}
		text += "\nTransaction hash: " + r.TxHash
		if result.ExplorerURL != "" {
			text += "\n[View transaction](" + result.ExplorerURL + ")"
		}
		text += "\n" + receiptGuidance
	}
	return &sdk.CallToolResult{Content: []sdk.Content{&sdk.TextContent{Text: text}}}, result, nil
}
