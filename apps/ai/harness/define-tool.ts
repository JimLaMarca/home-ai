import { z } from "zod";
import type { HaikuAccess } from "../shared/haiku-switches.ts";
import { ToolError } from "../shared/tool-error.ts";
import type { Tool, ToolAccess, ToolResult } from "./registry.ts";

/**
 * What a tool gives back: just the text for the model, or the text with what it found.
 */
export type ToolReply = string | Omit<ToolResult, "ok" | "declined">;

/**
 * One tool, written once. Chat and jobs both use it, and it works the same inside home-ai as in the tool server.
 */
export type ToolDefinition<Input extends z.ZodRawShape = z.ZodRawShape> = {
  name: string;
  /**
   * The model's only guide to when and how to use the tool
   */
  description: string;
  /**
   * Who gets it. Required, so nobody can forget it.
   */
  access: ToolAccess;
  /**
   * Which switch lets Haiku use it, "always", or "never". Haiku doesn't run on this computer, so this decides what
   * may leave it. Required too.
   */
  haiku: HaikuAccess;
  /**
   * Whether it changes something. Those wait for the user's OK.
   */
  changesThings: boolean;
  /**
   * What the approval card asks, like "Add this recipe to Kitchen?"
   */
  title?: string;
  /**
   * Leaves out "allow for this chat", so the user sees every single call
   */
  askEveryTime?: boolean;
  /**
   * The input with a link the tool opens. The user has to approve links they didn't type.
   */
  linkInput?: string;
  /**
   * For a slow tool that needs longer than the usual limit
   */
  timeoutMs?: number;
  /**
   * Lets jobs use it too, and says what to call it in a text when it fails, like "to-dos". Only for tools that read.
   */
  jobLabel?: string;
  /**
   * What to say when it fails, like "Couldn't read the calendar"
   */
  failure: string;
  input: Input;
  /**
   * Shows what a call would change, for the approval card, without changing anything
   */
  preview?(input: z.output<z.ZodObject<Input>>, signal: AbortSignal): Promise<string> | string;
  run(input: z.output<z.ZodObject<Input>>, signal: AbortSignal): Promise<ToolReply> | ToolReply;
};

/**
 * Checks a tool's types, so its input matches what run() gets.
 */
export function defineTool<Input extends z.ZodRawShape>(tool: ToolDefinition<Input>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

/**
 * Runs a tool, or its preview, and turns a failure into an answer for the model.
 *
 * @param input the input, already checked against the tool's schema
 */
export async function runTool(
  tool: ToolDefinition,
  action: "run" | "preview",
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ToolResult> {
  try {
    const reply = await tool[action]!(input, signal);
    return typeof reply === "string" ? { ok: true, text: reply } : { ok: true, ...reply };
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, text: error.message };
    return { ok: false, text: `${tool.failure}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Makes a tool that runs right here, for the ones that need to know who's asking.
 */
export function toLocalTool(definition: ToolDefinition): Tool {
  const schema = z.object(definition.input);
  const checkAndRun =
    (action: "run" | "preview") =>
    async (args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> => {
      const input = schema.safeParse(args);
      if (!input.success) return { ok: false, text: `${definition.failure}: ${z.prettifyError(input.error)}` };
      return runTool(definition, action, input.data, signal);
    };
  const { name, description, title, access, haiku, changesThings, askEveryTime, linkInput, timeoutMs, jobLabel } =
    definition;
  return {
    ...{ name, description, title, access, haiku, askEveryTime, linkInput, timeoutMs, jobLabel },
    needsApproval: changesThings,
    inputSchema: z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>,
    ...(definition.preview ? { preview: checkAndRun("preview") } : {}),
    call: checkAndRun("run"),
  };
}
