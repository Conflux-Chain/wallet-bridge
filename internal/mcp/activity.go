package mcp

import (
	"context"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
	"github.com/Conflux-Chain/wallet-bridge/internal/client"
	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
)

type activityInput struct {
	Limit *int   `json:"limit,omitempty" jsonschema:"Number of requests to return (1 to 50, default 50)."`
	After string `json:"after,omitempty" jsonschema:"The nextAfter cursor returned by the previous page."`
}

func (t walletTools) listActivity(ctx context.Context, _ *sdk.CallToolRequest, in activityInput) (*sdk.CallToolResult, api.ActivityListResponse, error) {
	c, err := client.New(t.dataDir)
	if err != nil {
		return nil, api.ActivityListResponse{}, err
	}
	limit := 50
	if in.Limit != nil {
		limit = *in.Limit
	}
	page, err := c.ListActivity(ctx, limit, in.After)
	return nil, page, err
}
