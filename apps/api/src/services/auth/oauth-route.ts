import type { VercelRequest } from "@vercel/node";
import { withMethods } from "../../http/response.js";
import { ApiError, loggable, type ApiHandler } from "../http.js";
import { agencyEnabled } from "../workspaces.js";
import { OAuthError } from "./mcp-connections.js";

/** OAuth clients read plain JSON and their own error shape, not the API's envelope. */
export function withOAuth(method: "GET" | "POST", answer: (request: VercelRequest) => unknown, status = 200): ApiHandler {
  return withMethods([method], async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    try {
      if (!agencyEnabled()) throw new OAuthError("invalid_request", "Source MCP requires the agency directory.", 404);
      const body = await answer(request);
      response.status(status).json(body);
    } catch (error) {
      if (error instanceof OAuthError) {
        response.status(error.status).json({ error: error.code, error_description: error.message });
        return;
      }
      // Never "invalid_grant": the agent would throw a working connection away.
      if (!(error instanceof ApiError)) console.error(loggable(error));
      const unavailable = error instanceof ApiError && error.status === 503;
      response.status(unavailable ? 503 : 500).json({
        error: unavailable ? "temporarily_unavailable" : "server_error",
        error_description: unavailable ? "Source is temporarily unavailable. Try again in a moment." : "Unexpected API error."
      });
    }
  });
}
