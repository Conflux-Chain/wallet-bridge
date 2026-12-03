package cli

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/big"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/client"
)

const connectUsage = "Usage: wallet-bridge connect --chain-id <decimal|0xhex> [--client-name <name>] [--intent <text>] [--chain-name <name>] [--no-wait] [--no-open] [--json] [--data-dir <absolute path>]"
const chainIDHint = "Use decimal (e.g. 71) or 0x-prefixed hexadecimal (e.g. 0x47)."

type connectOptions struct {
	input                  api.ConnectionCreateRequest
	noWait, noOpen, asJSON bool
}

var chainArgument = regexp.MustCompile(`^([0-9]+|0x[0-9a-fA-F]+)$`)

func runConnect(args []string, deps Dependencies, stdout, stderr io.Writer) int {
	var opts connectOptions
	flags := flag.NewFlagSet("connect", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	chain := flags.String("chain-id", "", "Required target EVM chain ID. "+chainIDHint)
	flags.StringVar(&opts.input.ClientName, "client-name", "Wallet Bridge CLI", "Name displayed to the user")
	flags.StringVar(&opts.input.Intent, "intent", "", "Optional description shown to the user")
	flags.StringVar(&opts.input.ChainName, "chain-name", "", "Override the displayed network name. By default, show the known name or chain ID.")
	flags.BoolVar(&opts.noWait, "no-wait", false, "Return the request immediately. By default, wait for the connection result.")
	flags.BoolVar(&opts.noOpen, "no-open", false, "Print the link for manual opening. By default, open the browser.")
	flags.BoolVar(&opts.asJSON, "json", false, outputJSONHelp)
	dir := flags.String("data-dir", "", dataDirHelp)
	if code, done := parseFlags(flags, args, connectUsage, stdout, stderr, requiredArgument{flagName: "chain-id"}); done {
		return code
	}
	switch {
	case *chain == "":
		return argumentError(stderr, opts.asJSON, "--chain-id is required. "+chainIDHint)
	case len(*chain) > api.MaxConnectionBody:
		return argumentError(stderr, opts.asJSON, "--chain-id is too long. "+chainIDHint)
	case !chainArgument.MatchString(*chain):
		return argumentError(stderr, opts.asJSON, "--chain-id has an invalid format. "+chainIDHint)
	}
	if flags.NArg() != 0 {
		return unexpectedArguments(flags, stderr)
	}
	base := 10
	digits, hex := strings.CutPrefix(*chain, "0x")
	if hex {
		base = 16
	}
	number, _ := new(big.Int).SetString(digits, base)
	opts.input.ChainID = "0x" + number.Text(16)
	if !deps.BuildInfo.UIEmbedded {
		return commandError(stderr, opts.asJSON, &client.Error{Code: "ui_unavailable", Message: "Use a Wallet Bridge build with the embedded connection page"}, "")
	}
	if deps.NewClient == nil || (!opts.noOpen && deps.OpenBrowser == nil) {
		return commandError(stderr, opts.asJSON, nil, "Connection client is unavailable")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	c, err := deps.NewClient(*dir)
	if err == nil {
		err = c.EnsureApprovalPage(ctx, "connection", false)
	}
	if err != nil {
		return requestCommandError(ctx, stderr, opts.asJSON, "connection", "", "", err)
	}
	opts.input.ID = client.NewConnectionID()
	return submitConnect(ctx, c, opts, deps.OpenBrowser, stdout, stderr)
}

type connectionClient interface {
	ApprovalLink(context.Context, string, string, string) (string, error)
	CreateConnection(context.Context, api.ConnectionCreateRequest) (api.ConnectionResponse, error)
	GetConnection(context.Context, string) (api.ConnectionResponse, error)
	GetSession(context.Context, string) (api.SessionResponse, error)
}

type connectResult struct {
	api.ConnectionResponse
	URL     string               `json:"url,omitempty"`
	Session *api.SessionResponse `json:"session,omitempty"`
}

func submitConnect(ctx context.Context, c connectionClient, opts connectOptions, open func(string) error, stdout, stderr io.Writer) int {
	id := opts.input.ID
	var url string
	fail := func(err error) int { return requestCommandError(ctx, stderr, opts.asJSON, "connection", id, url, err) }
	request, err := c.CreateConnection(ctx, opts.input)
	var failure *client.Error
	if ctx.Err() == nil && errors.As(err, &failure) && failure.Code == "request_failed" {
		request, err = c.CreateConnection(ctx, opts.input)
	}
	if err == nil && request.State == "pending" {
		url, err = c.ApprovalLink(ctx, "connection", id, request.ExpiresAt)
		if errors.As(err, &failure) && failure.Code == "approval_unavailable" {
			request, err = c.GetConnection(ctx, id)
		}
	}
	if err != nil {
		return fail(err)
	}
	result := connectResult{ConnectionResponse: request, URL: url}
	if !opts.noWait {
		if err := writeConnectResult(stderr, opts.asJSON, result); err != nil {
			return fail(err)
		}
	}
	if !opts.noOpen && url != "" && ctx.Err() == nil {
		if err := open(result.URL); err != nil {
			return fail(&client.Error{Code: "browser_open_failed", Message: "Open the complete approval URL in the browser with your wallet"})
		}
	}
	if !opts.noWait {
		result.ConnectionResponse, err = waitConnection(ctx, c, request)
		if err != nil {
			return fail(err)
		}
		if result.State != "succeeded" {
			url = ""
			return fail(&client.Error{Code: "connection_" + result.State, Message: "Connection " + result.State})
		}
		session, err := c.GetSession(ctx, result.SessionID)
		if err != nil {
			return fail(err)
		}
		if session.ConnectionID != id || session.ChainID != opts.input.ChainID || result.ChainID != opts.input.ChainID {
			return fail(&client.Error{Code: "request_failed", Message: "The Session does not match the original connection"})
		}
		if session.State != "active" {
			return fail(&client.Error{Code: "session_closed", Message: "The resulting Session has already closed"})
		}
		result.Session = &session
	}
	if err := writeConnectResult(stdout, opts.asJSON, result); err != nil {
		return fail(err)
	}
	return 0
}

func waitConnection(ctx context.Context, c connectionClient, request api.ConnectionResponse) (api.ConnectionResponse, error) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for request.State == "pending" {
		select {
		case <-ctx.Done():
			return request, ctx.Err()
		case <-tick.C:
			next, err := c.GetConnection(ctx, request.ID)
			if err != nil {
				return request, err
			}
			request = next
		}
	}
	return request, nil
}

func writeConnectResult(out io.Writer, asJSON bool, result connectResult) error {
	var err error
	switch {
	case asJSON:
		err = json.NewEncoder(out).Encode(result)
	case result.Session != nil:
		err = writeSession(out, false, *result.Session)
	case result.URL == "":
		err = writeConnection(out, false, result.ConnectionResponse)
	default:
		_, err = fmt.Fprintf(out, "Connection %s (%s)\nOpen: %s\nExpires at: %s\n", result.ID, result.State, result.URL, result.ExpiresAt)
	}
	if err != nil {
		return &client.Error{Code: "output_error", Message: "Cannot write the connection result"}
	}
	return nil
}

func requestCommandError(ctx context.Context, stderr io.Writer, asJSON bool, kind, id, url string, err error) int {
	code := 1
	var failure *client.Error
	if ctx.Err() != nil {
		code = 130
		failure = &client.Error{Code: "interrupted", Message: "The local " + kind + " command was interrupted"}
	} else if !errors.As(err, &failure) {
		failure = &client.Error{Code: "request_failed", Message: "Request operation failed"}
	}
	if asJSON {
		json.NewEncoder(stderr).Encode(struct {
			*client.Error
			ID  string `json:"id,omitempty"`
			URL string `json:"url,omitempty"`
		}{failure, id, url})
	} else {
		fmt.Fprintln(stderr, failure)
		if id != "" {
			fmt.Fprintf(stderr, "Check: wallet-bridge %s get %s (use the same data directory)\n", kind, id)
		}
		if url != "" {
			fmt.Fprintln(stderr, "Open:", url)
		}
	}
	return code
}
