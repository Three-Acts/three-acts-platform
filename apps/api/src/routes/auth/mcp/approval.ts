import { requireAgencyPerson } from "../../../services/agency/service.js";
import { answerRequest, describeRequest, OAuthError, type ConnectionRequest } from "../../../services/auth/mcp-connections.js";
import { ApiError, ok, readJsonBody, withApi } from "../../../services/http.js";

/**
 * Source's own approval page. It needs the person's Source session, so an agent
 * can't approve itself.
 *
 * GET  ?<the agent's request> -> { name, website? }
 * POST { ...the agent's request, allow } -> { redirect }
 */
export default withApi(["GET", "POST"], async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const { person } = await requireAgencyPerson(request);
  try {
    if (request.method === "GET") return ok(response, describeRequest(request, request.query));
    const { allow, ...input } = readJsonBody<ConnectionRequest & { allow?: unknown }>(request);
    if (typeof allow !== "boolean") throw new ApiError(400, "invalid_request", "Allow or refuse the agent.");
    ok(response, await answerRequest(request, input, person, allow));
  } catch (error) {
    if (error instanceof OAuthError) throw new ApiError(422, error.code, error.message);
    throw error;
  }
});
