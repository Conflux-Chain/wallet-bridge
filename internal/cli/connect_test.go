package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/client"
)

// Unexpected reads fail the test: asynchronous submission never polls or accesses a Session.
type retryConnectClient struct {
	connectionClient
	attempts []api.ConnectionCreateRequest
}

func (*retryConnectClient) ApprovalLink(_ context.Context, kind, id, _ string) (string, error) {
	return testApprovalURL(kind, id), nil
}

func testApprovalURL(kind, id string) string {
	return api.Origin + "/?" + kind + "=" + id + "#approval=1234567890000." + strings.Repeat("ab", 32)
}

func (c *retryConnectClient) CreateConnection(_ context.Context, input api.ConnectionCreateRequest) (api.ConnectionResponse, error) {
	c.attempts = append(c.attempts, input)
	if len(c.attempts) == 1 {
		return api.ConnectionResponse{}, &client.Error{Code: "request_failed", Message: "Response lost"}
	}
	return api.ConnectionResponse{ID: input.ID, ChainID: input.ChainID, State: "pending"}, nil
}

func TestConnectRetryAndOpenOnce(t *testing.T) {
	input := api.ConnectionCreateRequest{ID: client.NewConnectionID(), ClientName: "CLI", ChainID: "0x47"}
	for _, interrupt := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		c := new(retryConnectClient)
		var out, diag bytes.Buffer
		opens := 0
		open := func(url string) error {
			opens++
			if url != testApprovalURL("connection", input.ID) {
				t.Fatal("unexpected browser target")
			}
			if interrupt {
				if !strings.Contains(diag.String(), input.ID) {
					t.Fatal("request ID was unavailable before waiting")
				}
				cancel()
			}
			return nil
		}
		code := submitConnect(ctx, c, connectOptions{input: input, noWait: !interrupt, asJSON: true}, open, &out, &diag)
		cancel()
		if len(c.attempts) != 2 || c.attempts[0] != input || c.attempts[1] != input || opens != 1 {
			t.Fatal("retry changed inputs or reopened the browser")
		}
		if interrupt {
			if code != 130 || out.Len() != 0 || !strings.Contains(diag.String(), `"code":"interrupted"`) {
				t.Fatal("interrupted CLI reported an incorrect outcome")
			}
		} else {
			var receipt connectResult
			if code != 0 || diag.Len() != 0 || json.Unmarshal(out.Bytes(), &receipt) != nil || receipt.ID != input.ID || receipt.Session != nil || receipt.URL != testApprovalURL("connection", input.ID) {
				t.Fatal("invalid asynchronous receipt")
			}
		}
	}
}

func TestConnectOpenFailureReturnsCompleteLink(t *testing.T) {
	input := api.ConnectionCreateRequest{ID: client.NewRequestID(), ClientName: "CLI", ChainID: "0x47"}
	var out, diag bytes.Buffer
	code := submitConnect(t.Context(), new(retryConnectClient), connectOptions{input: input, noWait: true, asJSON: true},
		func(string) error { return errors.New("no default browser") }, &out, &diag)
	var failure struct{ Code, ID, URL string }
	if code != 1 || out.Len() != 0 || json.Unmarshal(diag.Bytes(), &failure) != nil || failure.Code != "browser_open_failed" ||
		failure.ID != input.ID || failure.URL != testApprovalURL("connection", input.ID) {
		t.Fatal("missing original approval URL after browser launch failure")
	}
}

func TestConnectValidatesBeforeStartup(t *testing.T) {
	for _, args := range [][]string{
		{"connect"}, {"connect", "--chain-id", "-1"}, {"connect", "--chain-id", "0xz"},
		{"connect", "--chain-id", "1e5"}, {"connect", "--chain-id", "1", "--client-name", "  "},
		{"connect", "--chain-id", "1", "--data-dir", "relative"}, {"connect", "--chain-id", "1", "extra"},
	} {
		var out, diag bytes.Buffer
		if code := Run(args, Dependencies{}, &out, &diag); code != 2 || out.Len() != 0 {
			t.Fatalf("invalid args: %v, exit %d", args, code)
		}
	}
}

func TestConnectChainIDDiagnostic(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		args         []string
	}{
		{"omitted", "required", nil},
		{"empty", "required", []string{"--chain-id="}},
		{"missing value", "requires a value", []string{"--chain-id"}},
		{"invalid", "invalid format", []string{"--chain-id", "nope"}},
		{"incomplete hex", "invalid format", []string{"--chain-id", "0x"}},
		{"oversized", "too long", []string{"--chain-id", strings.Repeat("1", api.MaxConnectionBody+1)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, asJSON := range []bool{false, true} {
				args := []string{"connect"}
				if asJSON {
					args = append(args, "--json")
				}
				var out, diag bytes.Buffer
				if code := Run(append(args, tc.args...), Dependencies{}, &out, &diag); code != 2 || out.Len() != 0 {
					t.Fatalf("exit %d, stdout %q", code, &out)
				}
				message := diag.String()
				if asJSON {
					var failure client.Error
					if err := json.Unmarshal(diag.Bytes(), &failure); err != nil || failure.Code != "bad_request" {
						t.Fatalf("expected JSON bad_request, got %q", &diag)
					}
					message = failure.Message
				}
				for _, want := range []string{"--chain-id", tc.reason, "71", "0x47"} {
					if !strings.Contains(message, want) {
						t.Errorf("%q lacks %q", message, want)
					}
				}
			}
		})
	}
}
