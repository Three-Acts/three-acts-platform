import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerCatalog, serverInfo, serverOptions } from "./catalog.mjs";
import { removePhotoDetails } from "../../src/domains/cms-schema/photo-details.ts";

const server = new McpServer(serverInfo, serverOptions);
registerCatalog(server, {
  token: process.env.SOURCE_SESSION_TOKEN,
  origin: process.env.SOURCE_API_ORIGIN || "https://api.threeacts.dev",
  transport: fetch,
  clean: removePhotoDetails
});
await server.connect(new StdioServerTransport());
