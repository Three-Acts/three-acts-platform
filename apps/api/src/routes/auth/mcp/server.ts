import { serverMetadata } from "../../../services/auth/mcp-connections.js";
import { withOAuth } from "../../../services/auth/oauth-route.js";

/** How that server works and where its pages are (RFC 8414). */
export default withOAuth("GET", serverMetadata);
