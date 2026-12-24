import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolDefinition } from "../../harness/define-tool.ts";
import { registerMcpTools, serveTools } from "../../harness/mcp-tools.ts";
import { ToolRegistry, type ToolResult } from "../../harness/registry.ts";

/**
 * Offers tools over MCP and connects to them, the way home-ai does, but without starting another program.
 */
export async function connectTools(tools: ToolDefinition[]): Promise<ToolRegistry> {
  const server = new McpServer({ name: "test", version: "0" });
  serveTools(server, tools);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const registry = new ToolRegistry();
  await registerMcpTools(registry, () => client, 5000);
  return registry;
}

/**
 * Calls one tool over MCP.
 */
export async function callTool(
  tools: ToolDefinition[],
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return (await connectTools(tools)).callTool(name, args, AbortSignal.timeout(5000));
}
