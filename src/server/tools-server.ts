// A standalone MCP server that offers every tool in ./tools.
//
// The harness starts this as a child process and talks to it over stdio (JSON-RPC on
// stdin/stdout). Because stdout IS the protocol channel, nothing here may console.log:
// anything diagnostic goes to stderr.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { allTools } from "./tools/index.ts";

const server = new McpServer({ name: "home-ai-tools", version: "0.2.0" });
for (const register of allTools) register(server);

await server.connect(new StdioServerTransport());
console.error(`[tools-server] ready with ${allTools.length} tools`);
