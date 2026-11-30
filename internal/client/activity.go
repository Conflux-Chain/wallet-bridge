package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"

	"github.com/Conflux-Chain/wallet-bridge/internal/api"
)

// ListActivity starts or reuses the local service and reads one page of history.
func (c *Client) ListActivity(ctx context.Context, limit int, after string) (api.ActivityListResponse, error) {
	var page api.ActivityListResponse
	if limit < 1 || limit > 50 {
		return page, &Error{Code: "bad_request", Message: "Use a page size from 1 to 50"}
	}
	query := url.Values{"limit": {strconv.Itoa(limit)}}
	if after != "" {
		if !api.ValidActivityCursor(after) {
			return page, &Error{Code: "bad_request", Message: "Use the nextAfter cursor from the previous activity page"}
		}
		query.Set("after", after)
	}
	if _, err := c.Ensure(ctx); err != nil {
		return page, err
	}
	data, _, err := c.request(ctx, http.MethodGet, "/api/v1/activity?"+query.Encode(), requestOptions{
		capability: "activity.list", expected: http.StatusOK, responseLimit: limit * transactionResponseLimit,
	})
	if err != nil {
		return page, err
	}
	if err := json.Unmarshal(data, &page); err != nil || page.Activities == nil || len(page.Activities) > limit ||
		(page.NextAfter != "" && (!api.ValidActivityCursor(page.NextAfter) || len(page.Activities) != limit || page.NextAfter == after)) {
		return api.ActivityListResponse{}, &Error{Code: "request_failed", Message: "The service returned an invalid activity page"}
	}
	for _, row := range page.Activities {
		if !validHex(row.ID, 16) || !validTimestamp(row.CreatedAt) || !canonicalChainID.MatchString(row.ChainID) ||
			(row.Kind != "connection" && row.Kind != "transaction") {
			return api.ActivityListResponse{}, &Error{Code: "request_failed", Message: "The service returned an invalid activity record"}
		}
	}
	return page, nil
}
