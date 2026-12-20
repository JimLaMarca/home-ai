// Starts the MCP tool server as a child process and fills a registry from it.
// Shared by the terminal chat and the web UI; both keep one tool server for their lifetime.

import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Config } from "./config.ts";
import { registerMcpTools, ToolRegistry } from "./registry.ts";

export type ToolServer = { registry: ToolRegistry; close(): Promise<void> };

export async function startToolServer(cfg: Config): Promise<ToolServer> {
  const client = new Client({ name: "home-ai-harness", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath, // this same node binary
    args: [path.resolve(import.meta.dirname, "../server/tools-server.ts")],
    env: { ...getDefaultEnvironment(), HOME_AI_DOCS: cfg.docsRoot },
    stderr: "ignore", // the server's stderr is diagnostics only
  });
  await client.connect(transport);

  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, cfg.toolTimeoutMs);
  return { registry, close: () => client.close() };
}
