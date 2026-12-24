// The program that runs the AI's tools, apart from home-ai itself. home-ai starts it and talks to it over
// stdin and stdout, so nothing in here may console.log. Errors go to stderr.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ToolSettings } from "../config.ts";
import { serveTools } from "../harness/mcp-tools.ts";
import { createTools } from "./index.ts";

const settings = JSON.parse(process.env.HOME_AI_TOOL_SETTINGS ?? "{}") as ToolSettings;
const server = new McpServer({ name: "home-ai-tools", version: "0.3.0" });
serveTools(server, createTools(settings));
await server.connect(new StdioServerTransport());
