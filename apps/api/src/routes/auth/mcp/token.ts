import { exchangeToken, OAuthError } from "../../../services/auth/mcp-connections.js";
import { withOAuth } from "../../../services/auth/oauth-route.js";

/** Trades an approved code, or the last renewal, for an hour of access and the next renewal. */
export default withOAuth("POST", (request) => {
  if (typeof request.body !== "string") throw new OAuthError("invalid_request", "Send the form as application/x-www-form-urlencoded.");
  return exchangeToken(request, new URLSearchParams(request.body));
});
