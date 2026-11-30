// Package api exposes the local service HTTP interface.
//
// @title Wallet Bridge Local API
// @version 1.19
// @description Local service access, browser authorization, client connection/Session and transaction lifecycle, browser execution coordination, wallet handoff and connection consent.
// @host 127.0.0.1:18765
// @BasePath /api/v1
// @schemes http
// @securityDefinitions.apikey ServiceBearer
// @in header
// @name Authorization
// @description Bearer token from the current user's client.key, shared by trusted local clients for service access and management.
// @securityDefinitions.apikey BrowserCookie
// @in header
// @name Cookie
// @description Swagger 2.0 represents this cookie as a header. Use wallet_bridge_browser=<secret>. Browser connection mutations require the exact local Origin. Reads may omit it. Browser clients receive the cookie through Set-Cookie, never through JSON.
// @securityDefinitions.apikey ApprovalLink
// @in header
// @name X-Wallet-Bridge-Approval
// @description Value of the approval parameter in the fragment of the link issued for this request.
// @securityDefinitions.apikey ApprovalPage
// @in header
// @name X-Wallet-Bridge-Page
// @description Random per-page secret (16 bytes as lowercase hex) generated before execution. Keep it through the original wallet call. Do not include it in links.
package api
