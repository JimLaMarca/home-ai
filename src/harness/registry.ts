// The tool registry: the one place that knows which tools exist and how to run them.
//
// The agent loop only sees this interface: "give me the specs to send to the model" and
// "run tool X with these args". It doesn't know or care that read_file lives in an MCP server.
// Adding a second MCP server, or a plain local function as a tool, means registering it here;
// the loop doesn't change.

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolSpec } from "./ollama.ts";

export type ToolResult = { ok: boolean; text: string };

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>; // JSON Schema
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
}

export class ToolRegistry {
  #tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.#tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  names(): string[] {
    return [...this.#tools.keys()];
  }

  /** Tool definitions in the shape Ollama's chat API expects. */
  specs(): ToolSpec[] {
    return [...this.#tools.values()].map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));
  }

  async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    const tool = this.#tools.get(name);
    // Models sometimes invent tool names. Say so, so the model can pick a real one.
    if (!tool) return { ok: false, text: `Unknown tool "${name}". Available: ${this.names().join(", ")}` };
    return tool.call(args, signal);
  }
}

/**
 * Asks an MCP server for its tools (tools/list) and registers an adapter for each one that
 * forwards calls to the server (tools/call).
 */
export async function registerMcpTools(
  registry: ToolRegistry,
  client: Client,
  timeoutMs: number,
): Promise<void> {
  const { tools } = await client.listTools();
  for (const t of tools) {
    registry.register({
      name: t.name,
      description: t.description ?? "",
      inputSchema: t.inputSchema,
      async call(args, signal) {
        // The MCP SDK has its own 60 s default request timeout, so pass ours explicitly too.
        const result = await client.callTool({ name: t.name, arguments: args }, undefined, {
          signal,
          timeout: timeoutMs,
        });
        const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
        const text = content
          .map((c) => (c.type === "text" ? c.text : `[${c.type} content omitted]`))
          .join("\n");
        return { ok: !result.isError, text };
      },
    });
  }
}
