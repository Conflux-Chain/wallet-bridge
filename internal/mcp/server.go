package mcp

import (
	"context"
	"fmt"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/buildinfo"
	"github.com/google/jsonschema-go/jsonschema"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

func approvalPrompt(action, url string, copyLink bool) string {
	if copyLink {
		return "```text\n" + url + "\n```"
	}
	return fmt.Sprintf("[%s](%s) in the browser with your wallet extension (ask for the full link to copy).", action, url)
}

func Run(ctx context.Context, info buildinfo.Info, dataDir string) error {
	server := sdk.NewServer(&sdk.Implementation{Name: "wallet-bridge", Version: info.Version}, &sdk.ServerOptions{
		Instructions: "Use the language of the user request for every chat card, action label, amount label and status. " +
			"For create_connection and create_transaction, set uiLanguage from this request: zh for Chinese, en otherwise. Write the optional intent in that page language using only the user-stated purpose. For example a Korean prompt gets a Korean chat card and English intent for the English approval page. Keep these fields identical on retries. " +
			"Present a pending connection link in one short sentence in the user's language. " +
			"For each pending transaction, show one Markdown blockquote card in the user's language. Inside the quote, use a heading for Pending signature and the user's intent " +
			"(use a neutral transaction title if unknown), then a bold funds line following create_transaction's transfer or quote rules, then the network name when known and decimal chain ID. End the card with the original approval link. " +
			"Use the action as the link label (Connect wallet or Review transaction) and tell the user to open it in the browser with their wallet extension. " +
			"Mention briefly that they can ask for the full link to copy. Let the user open it. Their chat client controls where links open. " +
			"If they ask to copy the URL, report an in-app browser, need another browser profile or cannot use a clickable link, " +
			"call get_connection or get_transaction with the original request ID and copyLink=true. Show the returned URL including its #approval fragment on its own line in a code block. " +
			"If the request has ended, report its state. In an in-app browser the page also offers Continue in system default browser (在系统默认浏览器继续). " +
			"Use a compact Markdown summary with the decision or result first. Keep full addresses and hashes copyable. " +
			"Show raw calldata, gas fields and internal IDs on request or when needed for recovery.",
		Capabilities: &sdk.ServerCapabilities{Tools: &sdk.ToolCapabilities{}},
	})
	tools := walletTools{dataDir: dataDir, uiEmbedded: info.UIEmbedded}
	sdk.AddTool(server, &sdk.Tool{
		Name: "list_activity", Description: "Read one page of local wallet activity, newest requests first. To continue, pass nextAfter as after. No wallet connection is needed.",
		Annotations: &sdk.ToolAnnotations{ReadOnlyHint: true},
	}, tools.listActivity)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "create_connection",
		Description: "Request a wallet connection on the specified EVM network. Generate a fresh random requestId before calling. Keep it and all input unchanged for retries. Show the target network (name when known and decimal chain ID) with the approval link immediately, then poll get_connection while the task is active.",
		Annotations: &sdk.ToolAnnotations{IdempotentHint: true, DestructiveHint: new(false)},
	}, tools.create)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "get_connection",
		Description: "Look up the original connection by requestId, including after an interruption. While pending, leave time between checks. Stop polling on succeeded, rejected, canceled or expired. On success, call get_session with the returned sessionId to show the fixed wallet, account and network.",
	}, tools.get)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "cancel_connection",
		Description: "Cancel a pending connection when the user wants to withdraw it. Returns the effective state if approval, refusal or expiry already took effect.",
		Annotations: &sdk.ToolAnnotations{IdempotentHint: true},
	}, tools.cancel)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "get_session",
		Description: "Look up a Session by sessionId. Summarize the connection state, fixed wallet name, network (name when known and decimal chain ID) and full account address together. Access renews an active Session's five-minute idle deadline.",
	}, tools.getSession)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "close_session",
		Description: "Close this Session and cancel its pending requests that have not reached the wallet. Returns the closed Session, including on repeat calls. A transaction already handed to the wallet may still return a hash.",
		Annotations: &sdk.ToolAnnotations{IdempotentHint: true},
	}, tools.closeSession)
	// Advertise the supported fields while preserving which fields were supplied to HTTP.
	input, err := jsonschema.For[transactionInput[api.TransactionPayload]](nil)
	if err != nil {
		return err
	}
	sdk.AddTool(server, &sdk.Tool{
		Name: "create_transaction", InputSchema: input,
		Description: "Create one transaction for browser review. Generate a fresh random requestId per intended transaction. Retry with the original ID and inputs. Provide the fixed Session sender and chain. " +
			"Show the pending transaction card immediately. For a plain transfer, show the native amount and recipient address on the funds line. " +
			"For a swap, show estimated spend → estimated receive together using only a still-valid quote returned in this conversation by the tool that built this same transaction. " +
			"If the quote is missing, stale or for another transaction, use one line saying the spend and receive amounts need verification and still offer review. " +
			"Omit irrelevant known zeros, but show zero when it is the user's intended test amount. Use get_transaction to follow the original request. The user confirms sending in the browser wallet.",
		Annotations: &sdk.ToolAnnotations{IdempotentHint: true, DestructiveHint: new(false)},
	}, tools.createTransaction)
	sdk.AddTool(server, &sdk.Tool{
		Name: "get_transaction",
		Description: "Look up the original requestId and report the current state. Only pending transactions have approval links. While pending or awaiting_wallet, leave time between checks. " +
			"On sent, immediately show Sent with the full hash and explorerUrl when available. Follow the receipt guidance in the result using the transaction's network. " +
			"Stop polling Bridge on other terminal or uncertain states. If uncertain, tell the user it may have been broadcast and keep the ID for later lookup. Never automatically resubmit.",
	}, tools.getTransaction)
	sdk.AddTool(server, &sdk.Tool{
		Name:        "cancel_transaction",
		Description: "Cancel a transaction still waiting for approval when the user withdraws it. Report the returned state. After handoff the wallet can still broadcast, and an earlier outcome is preserved.",
		Annotations: &sdk.ToolAnnotations{IdempotentHint: true},
	}, tools.cancelTransaction)
	return server.Run(ctx, &sdk.StdioTransport{})
}
