import type { HaikuAccess, HaikuSwitch } from "../shared/haiku-switches.ts";
import type { ToolSpec } from "./model-client.ts";

/**
 * What a tool call returned. declined means the user said no, so the tool never ran.
 */
export type ToolResult = {
  ok: boolean;
  text: string;
  declined?: boolean;
  /**
   * The names of what it found, like events and to-dos, so a job can check that its text has them all
   */
  found?: string[];
  /**
   * What it couldn't check while the rest worked, like "Dani's calendar"
   */
  unchecked?: string[];
};

/**
 * Who may use a tool: everyone who can open the AI, only admins, or people who can open the app it belongs to.
 */
export type ToolAccess = "everyone" | "admin" | { app: string };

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
   * Leaves out "allow for this chat", so the user sees every single call
   */
  askEveryTime?: boolean;
  access: ToolAccess;
  /**
   * Whether Haiku may use it, and which switch turns it on
   */
  haiku: HaikuAccess;
  /**
   * Set on tools that jobs may use too: what to call it in a text when it fails
   */
  jobLabel?: string;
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

/**
 * The one place that knows which tools exist and how to run them. The agent loop doesn't know or care whether
 * a tool lives in the tool server or right here.
 */
export class ToolRegistry {
  #tools = new Map<string, Tool>();

  register(tool: Tool): void {
    if (this.#tools.has(tool.name)) throw new Error(`Tool already registered: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  /**
   * These tools and some more, as a new registry.
   */
  with(tools: Tool[]): ToolRegistry {
    const combined = new ToolRegistry();
    for (const tool of [...this.#tools.values(), ...tools]) combined.register(tool);
    return combined;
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
      const { access } = tool;
      const mayUse = access === "everyone" || (access === "admin" ? person.admin : person.canOpenApp(access.app));
      if (mayUse) limited.register(tool);
    }
    return limited;
  }

  /**
   * The tools a job may use by itself: ones that say so, and only read.
   */
  limitToJobs(): ToolRegistry {
    const limited = new ToolRegistry();
    for (const tool of this.#tools.values()) if (tool.jobLabel && !tool.needsApproval) limited.register(tool);
    return limited;
  }

  /**
   * The tools a Haiku chat gets: the ones whose switch is on, and a few harmless ones like the time.
   */
  limitToHaiku(switchesOn: readonly HaikuSwitch[]): ToolRegistry {
    const limited = new ToolRegistry();
    for (const tool of this.#tools.values()) {
      const { haiku } = tool;
      if (haiku === "always" || (haiku !== "never" && switchesOn.includes(haiku))) limited.register(tool);
    }
    return limited;
  }

  has(name: string): boolean {
    return this.#tools.has(name);
  }

  /**
   * What to call a lookup in a text when it fails, like "to-dos".
   */
  getJobLabel(name: string): string | undefined {
    return this.#tools.get(name)?.jobLabel;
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
   * Whether the user has to see every call, so there's no "allow for this chat".
   */
  asksEveryTime(name: string): boolean {
    return this.#tools.get(name)?.askEveryTime ?? false;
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
