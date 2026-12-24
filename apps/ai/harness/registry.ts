// The tool registry: the one place that knows which tools exist and how to run them.
//
// The agent loop only ever asks it two things: "give me the specs to send to the model" and
// "run tool X with these args". It doesn't know or care that read_file lives in an MCP server.
// Adding a second MCP server, or a plain local function as a tool, means registering it here,
// and the loop doesn't change.

import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolSpec } from "./model-client.ts";

/**
 * What a tool call returned. declined means the user said no, so the tool never ran.
 */
export type ToolResult = { ok: boolean; text: string; declined?: boolean };

export interface Tool {
  name: string;
  description: string;
  /**
   * What to ask on the approval card, like "Add this recipe to Kitchen?"
   */
  title?: string;
  /**
   * JSON Schema for the tool's arguments
   */
  inputSchema: Record<string, unknown>;
  /**
   * The user has to approve each call before it runs (anything that changes something).
   */
  needsApproval: boolean;
  /**
   * The input that holds a link the tool opens, like "url". The user has to approve links they didn't
   * type themselves, even when the tool only reads.
   */
  linkInput?: string;
  /**
   * The app whose data the tool uses, like "kitchen". Only people who can open that app get the
   * tool. Left out for tools everyone may use.
   */
  app?: string;
  /**
   * Only for admins, like the server check
   */
  adminOnly?: boolean;
  /**
   * For a slow tool that needs longer than the usual limit
   */
  timeoutMs?: number;
  /**
   * Shows what a call would change, for the approval card. A failed result means the call can't
   * work, so there's nothing to ask the user.
   */
  preview?: (args: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>;
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
}

export class ToolRegistry {
  #tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.#tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  /**
   * Changes how one tool works. Does nothing if it isn't here, like for someone who may not use it.
   */
  replace(name: string, changes: Partial<Pick<Tool, "description" | "call">>): void {
    const tool = this.#tools.get(name);
    if (tool) this.#tools.set(name, { ...tool, ...changes });
  }

  /**
   * The same tools, without the ones this person may not use: admin tools, and tools that belong
   * to apps they can't open.
   *
   * @param person.canOpenApp whether they can open the app with this ID
   */
  limitToPerson(person: { admin: boolean; canOpenApp: (appId: string) => boolean }): ToolRegistry {
    const limited = new ToolRegistry();
    for (const tool of this.#tools.values()) {
      if (tool.adminOnly && !person.admin) continue;
      if (tool.app !== undefined && !person.canOpenApp(tool.app)) continue;
      limited.register(tool);
    }
    return limited;
  }

  /**
   * Only the tools with these names. Names that don't exist are skipped.
   */
  pick(names: string[]): ToolRegistry {
    const picked = new ToolRegistry();
    for (const name of names) {
      const tool = this.#tools.get(name);
      if (tool) picked.register(tool);
    }
    return picked;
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
   * The link a call would open.
   *
   * @returns null if the tool doesn't open links
   */
  getLink(name: string, args: Record<string, unknown>): string | null {
    const linkInput = this.#tools.get(name)?.linkInput;
    return linkInput === undefined ? null : String(args[linkInput] ?? "");
  }

  /**
   * How long a tool may run, when it needs something other than the usual limit.
   */
  getTimeoutMs(name: string): number | undefined {
    return this.#tools.get(name)?.timeoutMs;
  }

  /**
   * Works out what a call would change, without changing anything.
   *
   * @returns null if the tool has no preview
   */
  async previewTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult | null> {
    return (await this.#tools.get(name)?.preview?.(args, signal)) ?? null;
  }

  /**
   * What to ask the user when a tool needs their OK.
   */
  getTitle(name: string): string {
    return this.#tools.get(name)?.title ?? `Approve this change? (${name})`;
  }

  /**
   * The tool definitions in the shape the chat APIs expect. Ollama and OpenAI use the same one.
   */
  getToolSpecs(): ToolSpec[] {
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
  const callMcpTool = async (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    timeout: number,
  ): Promise<ToolResult> => {
    // The MCP SDK has its own 60 s default request timeout, so pass ours in explicitly too.
    const result = await client.callTool({ name, arguments: args }, undefined, { signal, timeout });
    const contentParts = (result.content ?? []) as Array<{ type: string; text?: string }>;
    const text = contentParts
      .map((part) => (part.type === "text" ? part.text : `[${part.type} content omitted]`))
      .join("\n");
    return { ok: !result.isError, text };
  };

  // Previews are for the approval card, so the model doesn't get them as tools of their own.
  const getPreviewName = (tool: (typeof tools)[number]) => tool._meta?.["home-ai/preview-tool"];
  const previewNames = new Set(tools.map(getPreviewName).filter((name) => name !== undefined));
  for (const mcpTool of tools) {
    if (previewNames.has(mcpTool.name)) continue;
    const app = mcpTool._meta?.["home-ai/app"];
    const ownTimeoutMs = Number(mcpTool._meta?.["home-ai/timeout-ms"]) || undefined;
    const previewName = getPreviewName(mcpTool);
    const linkInput = mcpTool._meta?.["home-ai/link-input"];
    registry.register({
      name: mcpTool.name,
      description: mcpTool.description ?? "",
      ...(mcpTool.title ? { title: mcpTool.title } : {}),
      inputSchema: mcpTool.inputSchema,
      // Fails closed: anything not marked read-only needs the user's OK, so a new tool that writes
      // is gated even if nobody thought about it. This trusts the server's own marking, which is
      // fine for our server; a third-party server's markings shouldn't be trusted like this.
      needsApproval: mcpTool.annotations?.readOnlyHint !== true,
      ...(linkInput === undefined ? {} : { linkInput: String(linkInput) }),
      ...(app === undefined ? {} : { app: String(app) }),
      adminOnly: mcpTool._meta?.["home-ai/admin-only"] === true,
      timeoutMs: ownTimeoutMs,
      ...(previewName === undefined
        ? {}
        : { preview: (args, signal) => callMcpTool(String(previewName), args, signal, ownTimeoutMs ?? timeoutMs) }),
      call: (args, signal) => callMcpTool(mcpTool.name, args, signal, ownTimeoutMs ?? timeoutMs),
    });
  }
}
