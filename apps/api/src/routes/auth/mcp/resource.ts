import { resourceMetadata } from "../../../services/auth/mcp-connections.js";
import { withOAuth } from "../../../services/auth/oauth-route.js";

/** What an agent reads first: which server signs people in for the MCP (RFC 9728). */
export default withOAuth("GET", resourceMetadata);
