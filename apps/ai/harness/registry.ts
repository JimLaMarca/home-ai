// The tool registry: the one place that knows which tools exist and how to run them.
//
// The agent loop only ever asks it two things: "give me the specs to send to the model" and
// "run tool X with these args". It doesn't know or care that read_file lives in an MCP server.
// Adding a second MCP server, or a plain local function as a tool, means registering it here,
// and the loop doesn't change.

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolSpec } from "./ollama.ts";

/**
 * What a tool call returned. declined means the user said no, so the tool never ran.
 */
export type ToolResult = { ok: boolean; text: string; declined?: boolean };

export interface Tool {
  name: string;
  description: string;
  /**
   * JSON Schema for the tool's arguments
   */
  inputSchema: Record<string, unknown>;
  /**
   * The user has to approve each call before it runs (anything that changes something).
   */
  needsApproval: boolean;
  /**
   * The app whose data the tool uses, like "kitchen". Only people who can open that app get the
   * tool. Left out for tools everyone may use.
   */
  app?: string;
  /**
   * For a slow tool that needs longer than the usual limit
   */
  timeoutMs?: number;
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
}

export class ToolRegistry {
  #tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.#tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  /**
   * The same tools, without the ones that belong to apps this person can't open.
   *
   * @param canOpenApp whether they can open the app with this ID
   */
  limitToApps(canOpenApp: (appId: string) => boolean): ToolRegistry {
    const limited = new ToolRegistry();
    for (const tool of this.#tools.values()) {
      if (tool.app === undefined || canOpenApp(tool.app)) limited.register(tool);
    }
    return limited;
  }

  listToolNames(): string[] {
    return [...this.#tools.keys()];
  }

  /**
   * Whether a tool waits for the user's approval before it runs. Unknown tools say no, since
   * callTool refuses them anyway.
   */
  needsApproval(name: string): boolean {
    return this.#tools.get(name)?.needsApproval ?? false;
  }

  /**
   * How long a tool may run, when it needs something other than the usual limit.
   */
  getTimeoutMs(name: string): number | undefined {
    return this.#tools.get(name)?.timeoutMs;
  }

  /**
   * A tool's description, for showing the user what they're approving.
   */
  describeTool(name: string): string {
    return this.#tools.get(name)?.description ?? "";
  }

  /**
   * The tool definitions in the shape Ollama's chat API expects.
   */
  getOllamaSpecs(): ToolSpec[] {
    return [...this.#tools.values()].map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
    }));
  }

  /**
   * Runs a tool by name.
   *
   * @param signal carries the tool's timeout and the run cap
   * @returns the tool's result. An unknown tool name comes back as a failed result, not an error,
   *   so the model can try again.
   */
  async callTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    const tool = this.#tools.get(name);
    // Models sometimes make up tool names. Tell it so it can pick a real one.
    if (!tool) return { ok: false, text: `Unknown tool "${name}". Available: ${this.listToolNames().join(", ")}` };
    return tool.call(args, signal);
  }
}

/**
 * Asks an MCP server for its tools (tools/list) and registers each one, so calling it forwards
 * the call to the server (tools/call).
 *
 * @param timeoutMs how long each tool call gets before it's cancelled, unless the tool asks for longer
 */
export async function registerMcpTools(registry: ToolRegistry, client: Client, timeoutMs: number): Promise<void> {
  const { tools } = await client.listTools();
  for (const mcpTool of tools) {
    const app = mcpTool._meta?.["home-ai/app"];
    const ownTimeoutMs = Number(mcpTool._meta?.["home-ai/timeout-ms"]) || undefined;
    registry.register({
      name: mcpTool.name,
      description: mcpTool.description ?? "",
      inputSchema: mcpTool.inputSchema,
      // Fails closed: anything not marked read-only needs the user's OK, so a new tool that writes
      // is gated even if nobody thought about it. This trusts the server's own marking, which is
      // fine for our server; a third-party server's markings shouldn't be trusted like this.
      needsApproval: mcpTool.annotations?.readOnlyHint !== true,
      ...(app === undefined ? {} : { app: String(app) }),
      timeoutMs: ownTimeoutMs,
      async call(args, signal) {
        // The MCP SDK has its own 60 s default request timeout, so pass ours in explicitly too.
        const result = await client.callTool({ name: mcpTool.name, arguments: args }, undefined, {
          signal,
          timeout: ownTimeoutMs ?? timeoutMs,
        });
        const contentParts = (result.content ?? []) as Array<{ type: string; text?: string }>;
        const text = contentParts
          .map((part) => (part.type === "text" ? part.text : `[${part.type} content omitted]`))
          .join("\n");
        return { ok: !result.isError, text };
      },
    });
  }
}
