package mcp

import (
	"context"
	"strings"
	"testing"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
)

func TestSentTransactionExplorer(t *testing.T) {
	hash := "0x" + strings.Repeat("ab", 32)
	for _, tc := range []struct {
		chain, want string
	}{
		{"0x406", "https://evm.confluxscan.org/tx/" + hash},
		{"0x47", "https://evmtestnet.confluxscan.org/tx/" + hash},
		{"0x123456", ""},
	} {
		t.Run(tc.chain, func(t *testing.T) {
			sent := api.TransactionResponse{State: "sent", TxHash: hash, Transaction: api.TransactionPayload{ChainID: tc.chain}}
			_, result, err := transactionReceipt(context.Background(), nil, sent, nil, false)
			if err != nil || result.ExplorerURL != tc.want || result.TxHash != hash || result.URL != "" {
				t.Fatalf("receipt = %+v, error = %v", result, err)
			}
		})
	}
}
