// The agent loop. This is the whole "agent":
//
//   repeat up to maxTurns:
//     send the conversation + tool specs to the model
//     if the reply has no tool calls -> it's the final answer, return it
//     otherwise run each tool call, add the results to the conversation, and go again
//
// Everything else (where tools come from, how they run, where logs go) gets passed in.

import { setTimeout as sleep } from "node:timers/promises";
import { countCharacters, type ContextBudget } from "./context-budget.ts";
import type { Logger } from "./logger.ts";
import { describeError } from "./logger.ts";
import { callModel, RunnerDownError, type Message, type ModelReply, type ModelSettings } from "./model-client.ts";
import type { ToolRegistry, ToolResult } from "./registry.ts";

/**
 * Progress callbacks, so a front end can show tool calls as they happen.
 */
export type AgentEvents = {
  onToolCall?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (name: string, result: ToolResult) => void;
};

/**
 * A tool call waiting for the user's OK.
 */
export type ApprovalRequest = {
  name: string;
  /**
   * What the user is asked, like "Add this recipe to Kitchen?"
   */
  title: string;
  args: Record<string, unknown>;
  /**
   * What exactly would change, for tools that can work it out beforehand
   */
  preview?: string;
  /**
   * The link it's about to open, when that's what the question is about. Each link needs its own OK, so
   * there's no "allow for this chat".
   */
  link?: string;
};

/**
 * How the user answered: approved (and how), or declined.
 */
export type ApprovalAnswer = { approved: true; how: "approved" | "allowed_for_chat" } | Refusal;

/**
 * Why a tool call didn't run. message is what the user wants changed, in their own words.
 * "not_changed" means the model then sent the same call again, so the user wasn't asked.
 */
type Refusal =
  | { approved: false; reason: "declined" | "no_answer" }
  | { approved: false; reason: "change_requested" | "not_changed"; message: string };

/**
 * Asks the user whether a tool may run. Must settle (declined is fine) when signal aborts.
 */
export type ApproveToolCall = (request: ApprovalRequest, signal: AbortSignal) => Promise<ApprovalAnswer>;

export type AgentOptions = AgentEvents & {
  model: ModelSettings;
  /**
   * Keeps the conversation small enough for the model. Kept by the caller, for the whole chat.
   */
  budget: ContextBudget;
  maxTurns: number;
  modelTimeoutMs: number;
  toolTimeoutMs: number;
  /**
   * aborted when the whole run hits its time cap
   */
  runSignal: AbortSignal;
  registry: ToolRegistry;
  logger: Logger;
  /**
   * Asks the user before a tool that changes something runs. Without it those tools never run.
   */
  approveToolCall?: ApproveToolCall;
  /**
   * Whether the user typed this link or approved it before. Other links need their OK. Without it, all do.
   */
  isKnownLink?: (link: string) => boolean;
};

export class MaxTurnsError extends Error {}

/**
 * How long to wait before trying again after the model's program went down, so it can restart.
 */
const RESTART_WAIT_MS = 3_000;

/**
 * The answer when an approval times out. Written here, not by the model.
 */
export const NO_ANSWER_REPLY =
  "I didn't get an answer to that approval, so I stopped there and that wasn't done. Ask again when you're ready.";

/**
 * Milliseconds since `startedAt` (from performance.now()), rounded for the logs.
 */
function millisecondsSince(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

/**
 * Runs the loop until the model gives a final answer.
 *
 * Heads up: this adds to `messages` as it goes (the model's replies and the tool results), so
 * the caller keeps the whole conversation for the next question.
 *
 * @param messages the conversation so far, ending with the new question
 * @param options the model, limits, tools, logger, and progress callbacks
 * @returns the model's final answer
 * @throws MaxTurnsError if there's still no answer after maxTurns model calls
 * @throws if the model call fails or the run hits its time cap
 */
export async function runAgent(messages: Message[], options: AgentOptions): Promise<string> {
  const { logger, registry, runSignal } = options;
  let callToChange = null as { call: string; message: string } | null; // what the user just asked to change

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    const modelStartedAt = performance.now();
    let reply;
    try {
      reply = await callModelWithRetry(messages, turn, options);
    } catch (error) {
      logger.log("model_error", { turn, ms: millisecondsSince(modelStartedAt), error: describeError(error) });
      throw error; // no model, no progress: give up on this question
    }

    const assistantMessage = reply.message;
    const toolCalls = assistantMessage.tool_calls ?? [];
    logger.log("model_call", {
      turn,
      ms: millisecondsSince(modelStartedAt),
      model: options.model.name,
      inputTokens: reply.inputTokens,
      outputTokens: reply.outputTokens,
      ...reply.timing,
      doneReason: reply.doneReason,
      toolCalls: toolCalls.map((toolCall) => toolCall.function.name),
    });
    messages.push(assistantMessage);

    if (toolCalls.length === 0) {
      logger.log("final_answer", { turn, chars: assistantMessage.content.length });
      return assistantMessage.content;
    }

    const changeRequests: string[] = [];
    let wentUnanswered = false; // the user didn't answer an approval, so they've likely walked away
    for (const toolCall of toolCalls) {
      const name = toolCall.function.name;
      const args = parseToolArguments(toolCall.function.arguments);
      options.onToolCall?.(name, args);

      // Tools that change something wait here for the user. The model can't skip this: the
      // answer comes from the person, through the front end, never from the model's reply.
      let approval: ApprovalAnswer | undefined;
      let linkApproval: ApprovalAnswer | undefined;
      let preview: ToolResult | null = null;
      const call = JSON.stringify([name, args]);
      const askUser = async (request: ApprovalRequest): Promise<ApprovalAnswer> => {
        const answer: ApprovalAnswer = options.approveToolCall
          ? await options.approveToolCall(request, runSignal)
          : { approved: false, reason: "no_answer" };
        if (runSignal.aborted) throw runSignal.reason; // the run ended while waiting
        callToChange =
          !answer.approved && answer.reason === "change_requested" ? { call, message: answer.message } : null;
        return answer;
      };
      const link = registry.getLink(name, args);
      const isNewLink = link !== null && !options.isKnownLink?.(link);
      if (callToChange?.call === call) {
        // Models sometimes send the same thing again. Don't make the user turn it down twice.
        approval = { approved: false, reason: "not_changed", message: callToChange.message };
      } else if (wentUnanswered && (isNewLink || registry.needsApproval(name))) {
        approval = { approved: false, reason: "no_answer" }; // don't make them sit through another wait
      } else {
        // The link comes first, since a preview may already open it.
        if (isNewLink)
          linkApproval = await askUser({ name, title: "Open this link?", args, preview: describeLink(link), link });
        if (linkApproval && !linkApproval.approved) {
          approval = linkApproval;
        } else if (registry.needsApproval(name)) {
          preview = await previewToolCall(name, args, options);
          if (runSignal.aborted) throw runSignal.reason;
          if (preview?.ok !== false)
            approval = await askUser({
              name,
              title: registry.getTitle(name),
              args,
              ...(preview ? { preview: preview.text } : {}),
            });
        }
      }

      const toolStartedAt = performance.now(); // after approval, so waiting on the user doesn't count
      let result: ToolResult;
      if (approval && !approval.approved) {
        result = {
          ok: false,
          declined: true,
          text: linkApproval ? describeLinkRefusal(approval) : describeRefusal(approval),
        };
      } else if (preview && !preview.ok) {
        result = preview; // it can't work, so the user wasn't asked and it doesn't run
      } else {
        try {
          const toolSignal = AbortSignal.any([
            runSignal,
            AbortSignal.timeout(registry.getTimeoutMs(name) ?? options.toolTimeoutMs),
          ]);
          result = await registry.callTool(name, args, toolSignal);
        } catch (error) {
          if (runSignal.aborted) throw error; // the run is over, so don't keep going
          // A tool that throws or times out goes back to the model as a failed result instead of
          // ending the run. The model can often recover by trying something else.
          result = { ok: false, text: `Tool "${name}" failed: ${describeError(error)}` };
        }
      }

      logger.log("tool_call", {
        turn,
        tool: name,
        args,
        ok: result.ok,
        ms: millisecondsSince(toolStartedAt),
        resultChars: result.text.length,
        ...(linkApproval ? { linkApproval: linkApproval.approved ? linkApproval.how : linkApproval.reason } : {}),
        ...(approval ? { approval: approval.approved ? approval.how : approval.reason } : {}),
        ...(approval?.approved && result.ok ? { result: result.text.slice(0, 10_000) } : {}), // what the change did, for the Changes tab
        ...(result.ok ? {} : { error: result.text }),
      });
      options.onToolResult?.(name, result);
      messages.push({ role: "tool", tool_name: name, content: result.text });
      if (approval && "message" in approval) changeRequests.push(writeChangeRequest(name, approval.message));
      if (approval && !approval.approved && approval.reason === "no_answer") wentUnanswered = true;
    }
    // Stop here instead of going back to the model, which tends to just ask the same thing again.
    if (wentUnanswered) {
      messages.push({ role: "assistant", content: NO_ANSWER_REPLY });
      logger.log("final_answer", { turn, chars: NO_ANSWER_REPLY.length });
      return NO_ANSWER_REPLY;
    }
    // After all the tool results, so they stay next to the calls they belong to.
    if (changeRequests.length > 0) messages.push({ role: "user", content: changeRequests.join("\n\n") });
  }

  logger.log("max_turns", { maxTurns: options.maxTurns });
  throw new MaxTurnsError(`Stopped after ${options.maxTurns} turns without a final answer.`);
}

/**
 * Makes the conversation fit, then calls the model. If the model's program went down (most likely
 * out of memory), tries once more with a smaller context.
 *
 * @throws RunnerDownError with a message for the user if the second try fails the same way
 */
async function callModelWithRetry(messages: Message[], turn: number, options: AgentOptions): Promise<ModelReply> {
  const { budget, logger, runSignal } = options;
  const tools = options.registry.getToolSpecs();

  const trimAndCall = async () => {
    const trimmed = budget.trim(messages, tools);
    if (trimmed) logger.log("context_trimmed", { turn, ...trimmed });
    const reply = await callModel({
      settings: { ...options.model, contextTokens: budget.contextTokens },
      messages,
      tools,
      // Each model call gets its own timeout, combined with the run-wide cap. Whichever fires first wins.
      signal: AbortSignal.any([runSignal, AbortSignal.timeout(options.modelTimeoutMs)]),
    });
    budget.recordUsage(countCharacters(messages, tools), reply.inputTokens);
    return reply;
  };

  try {
    return await trimAndCall();
  } catch (error) {
    if (!(error instanceof RunnerDownError)) throw error;
    budget.shrink();
    logger.log("model_retry", { turn, contextTokens: budget.contextTokens, error: describeError(error) });
    await sleep(RESTART_WAIT_MS, undefined, { signal: runSignal });
  }
  try {
    return await trimAndCall();
  } catch (error) {
    if (!(error instanceof RunnerDownError)) throw error;
    throw new RunnerDownError(
      "The model stopped working, most likely because the computer is out of memory. I tried twice. Close some apps, then ask again.",
      { cause: error },
    );
  }
}

/**
 * Works out what a call would change, for the user to approve.
 *
 * @returns null if the tool has no preview, or a failed result if the call can't work
 */
async function previewToolCall(
  name: string,
  args: Record<string, unknown>,
  options: AgentOptions,
): Promise<ToolResult | null> {
  const { registry, runSignal } = options;
  try {
    const signal = AbortSignal.any([
      runSignal,
      AbortSignal.timeout(registry.getTimeoutMs(name) ?? options.toolTimeoutMs),
    ]);
    return await registry.previewTool(name, args, signal);
  } catch (error) {
    return { ok: false, text: `Tool "${name}" failed: ${describeError(error)}` };
  }
}

/**
 * The full address a link really goes to, for the user to check.
 */
function describeLink(link: string): string {
  return URL.parse(link)?.href ?? link;
}

/**
 * What the model hears when the user didn't approve a tool call.
 */
function describeRefusal(refusal: Refusal): string {
  if (refusal.reason === "change_requested")
    return "Not done: nothing was changed. The user answered with a change, in their next message.";
  if (refusal.reason === "not_changed")
    return "Not done: nothing was changed. These are the same values the user just asked you to change.";
  const why = refusal.reason === "declined" ? "The user pressed Cancel" : "The user didn't answer in time";
  return `Not done: nothing was changed, and nothing is waiting for approval. ${why}. Tell them it wasn't done and ask what they'd like instead. Don't try it again unless they ask.`;
}

/**
 * What the model hears when the user didn't let it open a link.
 */
function describeLinkRefusal(refusal: Refusal): string {
  if (refusal.reason === "change_requested")
    return "The link wasn't opened. The user answered with a change, in their next message.";
  const why = refusal.reason === "declined" ? "the user chose not to open it" : "the user didn't answer in time";
  return `The link wasn't opened because ${why}, not because of a problem with the page. Say that in a few words and carry on without it. Don't try it again unless they ask.`;
}

/**
 * What the user wants changed, as a message from them. Local models follow the user's own messages
 * much better than the same words inside a tool result.
 */
function writeChangeRequest(toolName: string, message: string): string {
  return `I didn't approve that ${toolName} call, so it isn't done. I want it changed: "${message}"\nCall ${toolName} again with new values that do what I said, and keep the rest the same. If I don't want it at all anymore, don't call it.`;
}

/**
 * Ollama normally sends tool arguments as an object, but this handles a JSON string too.
 *
 * @param rawArguments the arguments from the model's tool call
 * @returns the arguments as an object, or {} if they can't be read
 */
function parseToolArguments(rawArguments: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof rawArguments !== "string") return rawArguments ?? {};
  try {
    const parsed: unknown = JSON.parse(rawArguments);
    const isObject = parsed !== null && typeof parsed === "object";
    return isObject ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
