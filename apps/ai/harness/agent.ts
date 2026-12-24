// The agent loop. This is the whole "agent":
//
//   repeat up to maxTurns:
//     send the conversation + tool specs to the model
//     if the reply has no tool calls -> it's the final answer, return it
//     otherwise run each tool call, add the results to the conversation, and go again
//
// Everything else (where tools come from, how they run, where logs go) gets passed in.

import { setTimeout as sleep } from "node:timers/promises";
import { ApprovalGate, writeChangeRequest, type ApprovalAnswer, type ApprovalGateOptions } from "./approval-gate.ts";
import { countCharacters, type ContextBudget } from "./context-budget.ts";
import type { Logger } from "./logger.ts";
import { describeError } from "./logger.ts";
import { callModel, RunnerDownError, type Message, type ModelReply, type ModelSettings } from "./model-client.ts";
import type { ToolResult } from "./registry.ts";

/**
 * Progress callbacks, so a front end can show tool calls as they happen.
 */
export type AgentEvents = {
  onToolCall?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (name: string, result: ToolResult) => void;
};

export type AgentOptions = AgentEvents &
  ApprovalGateOptions & {
    model: ModelSettings;
    /**
     * Keeps the conversation small enough for the model. Kept by the caller, for the whole chat.
     */
    budget: ContextBudget;
    maxTurns: number;
    modelTimeoutMs: number;
    logger: Logger;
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
  const { logger } = options;
  const gate = new ApprovalGate(options);

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    const modelStartedAt = performance.now();
    let reply: ModelReply;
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
    for (const toolCall of toolCalls) {
      const name = toolCall.function.name;
      const args = parseToolArguments(toolCall.function.arguments);
      options.onToolCall?.(name, args);

      const { refused, approval, linkApproval } = await gate.checkCall(name, args); // may wait for the user
      const toolStartedAt = performance.now(); // after approval, so waiting on the user doesn't count
      const result = refused ?? (await callTool(name, args, options));
      logger.log("tool_call", {
        turn,
        tool: name,
        args,
        ok: result.ok,
        ms: millisecondsSince(toolStartedAt),
        resultChars: result.text.length,
        ...(linkApproval ? { linkApproval: describeAnswer(linkApproval) } : {}),
        ...(approval ? { approval: describeAnswer(approval) } : {}),
        ...(approval?.approved && result.ok ? { result: result.text.slice(0, 10_000) } : {}), // what the change did, for the Changes tab
        ...(result.ok ? {} : { error: result.text }),
      });
      options.onToolResult?.(name, result);
      messages.push({ role: "tool", tool_name: name, content: result.text });
      if (approval && "message" in approval) changeRequests.push(writeChangeRequest(name, approval.message));
    }
    // Stop here instead of going back to the model, which tends to just ask the same thing again.
    if (gate.wentUnanswered) {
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
 * Runs one tool. A tool that throws or times out goes back to the model as a failed result instead of ending the
 * run, since the model can often recover by trying something else.
 *
 * @throws if the run is over
 */
async function callTool(name: string, args: Record<string, unknown>, options: AgentOptions): Promise<ToolResult> {
  const { registry, runSignal, toolTimeoutMs } = options;
  try {
    const timeout = AbortSignal.timeout(registry.getTimeoutMs(name) ?? toolTimeoutMs);
    const signal = AbortSignal.any([runSignal, timeout]);
    return await Promise.race([registry.callTool(name, args, signal), failWhenAborted(signal)]);
  } catch (error) {
    runSignal.throwIfAborted();
    return { ok: false, text: `Tool "${name}" failed: ${describeError(error)}` };
  }
}

/**
 * Stops the wait for a tool that doesn't watch the signal itself.
 */
function failWhenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/**
 * How the user answered, in one word for the logs.
 */
function describeAnswer(answer: ApprovalAnswer): string {
  return answer.approved ? answer.how : answer.reason;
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
