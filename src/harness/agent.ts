// The agent loop. This is the whole "agent":
//
//   repeat up to maxTurns:
//     send the conversation + tool specs to the model
//     if the reply has no tool calls -> it's the final answer, return it
//     otherwise run each tool call, add the results to the conversation, and go again
//
// Everything else (where tools come from, how they run, where logs go) gets passed in.

import type { Logger } from "./logger.ts";
import { describeError } from "./logger.ts";
import { callOllamaChat, type Message } from "./ollama.ts";
import type { ToolRegistry, ToolResult } from "./registry.ts";

/**
 * Progress callbacks, so a front end can show tool calls as they happen.
 */
export type AgentEvents = {
  onToolCall?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (name: string, result: ToolResult) => void;
};

export type AgentOptions = AgentEvents & {
  host: string;
  model: string;
  maxTurns: number;
  modelTimeoutMs: number;
  toolTimeoutMs: number;
  /**
   * aborted when the whole run hits its time cap
   */
  runSignal: AbortSignal;
  registry: ToolRegistry;
  logger: Logger;
};

export class MaxTurnsError extends Error {}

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

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    // Each model call gets its own timeout, combined with the run-wide cap. Whichever fires first wins.
    const modelSignal = AbortSignal.any([runSignal, AbortSignal.timeout(options.modelTimeoutMs)]);

    const modelStartedAt = performance.now();
    let reply;
    try {
      reply = await callOllamaChat({
        host: options.host,
        model: options.model,
        messages,
        tools: registry.getOllamaSpecs(),
        signal: modelSignal,
      });
    } catch (error) {
      logger.log("model_error", { turn, ms: millisecondsSince(modelStartedAt), error: describeError(error) });
      throw error; // no model, no progress: give up on this question
    }

    const assistantMessage = reply.message;
    const toolCalls = assistantMessage.tool_calls ?? [];
    logger.log("model_call", {
      turn,
      ms: millisecondsSince(modelStartedAt),
      model: options.model,
      inputTokens: reply.prompt_eval_count,
      outputTokens: reply.eval_count,
      doneReason: reply.done_reason,
      toolCalls: toolCalls.map((toolCall) => toolCall.function.name),
    });
    messages.push(assistantMessage);

    if (toolCalls.length === 0) {
      logger.log("final_answer", { turn, chars: assistantMessage.content.length });
      return assistantMessage.content;
    }

    for (const toolCall of toolCalls) {
      const name = toolCall.function.name;
      const args = parseToolArguments(toolCall.function.arguments);
      options.onToolCall?.(name, args);

      const toolStartedAt = performance.now();
      let result: ToolResult;
      try {
        const toolSignal = AbortSignal.any([runSignal, AbortSignal.timeout(options.toolTimeoutMs)]);
        result = await registry.callTool(name, args, toolSignal);
      } catch (error) {
        if (runSignal.aborted) throw error; // the run is over, so don't keep going
        // A tool that throws or times out goes back to the model as a failed result instead of
        // ending the run. The model can often recover by trying something else.
        result = { ok: false, text: `Tool "${name}" failed: ${describeError(error)}` };
      }

      logger.log("tool_call", {
        turn,
        tool: name,
        args,
        ok: result.ok,
        ms: millisecondsSince(toolStartedAt),
        resultChars: result.text.length,
        ...(result.ok ? {} : { error: result.text }),
      });
      options.onToolResult?.(name, result);
      messages.push({ role: "tool", tool_name: name, content: result.text });
    }
  }

  logger.log("max_turns", { maxTurns: options.maxTurns });
  throw new MaxTurnsError(`Stopped after ${options.maxTurns} turns without a final answer.`);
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
