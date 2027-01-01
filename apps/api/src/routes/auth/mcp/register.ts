import { registerClient } from "../../../services/auth/mcp-connections.js";
import { withOAuth } from "../../../services/auth/oauth-route.js";

/** An agent introduces itself (RFC 7591). This gives it no access. */
export default withOAuth("POST", (request) => registerClient(request.body), 201);
