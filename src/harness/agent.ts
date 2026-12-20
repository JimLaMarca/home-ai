// The agent loop. This is the whole "agent":
//
//   repeat up to maxTurns:
//     send the conversation + tool specs to the model
//     if the reply has no tool calls -> it's the final answer, return it
//     otherwise run each tool call, append the results to the conversation, go again
//
// Everything else (where tools come from, how they run, where logs go) is passed in.

import type { Logger } from "./logger.ts";
import { describeError } from "./logger.ts";
import { chat, type Message } from "./ollama.ts";
import type { ToolRegistry, ToolResult } from "./registry.ts";

/** Progress callbacks, so a front end can show tool calls as they happen. */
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
  runSignal: AbortSignal; // aborted when the whole run hits its time cap
  registry: ToolRegistry;
  logger: Logger;
};

export class MaxTurnsError extends Error {}

/**
 * Runs the loop until the model gives a final answer. Mutates `messages`: the assistant replies
 * and tool results are appended, so the caller keeps the conversation for the next question.
 */
export async function runAgent(messages: Message[], opts: AgentOptions): Promise<string> {
  const { logger, registry, runSignal } = opts;

  for (let turn = 1; turn <= opts.maxTurns; turn++) {
    // Each call gets its own timeout, combined with the run-wide cap. Whichever fires first wins.
    const modelSignal = AbortSignal.any([runSignal, AbortSignal.timeout(opts.modelTimeoutMs)]);

    const started = performance.now();
    let reply;
    try {
      reply = await chat({
        host: opts.host,
        model: opts.model,
        messages,
        tools: registry.specs(),
        signal: modelSignal,
      });
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      logger.log("model_error", { turn, ms, error: describeError(err) });
      throw err; // no model, no progress: give up on this question
    }

    const msg = reply.message;
    const toolCalls = msg.tool_calls ?? [];
    logger.log("model_call", {
      turn,
      ms: Math.round(performance.now() - started),
      model: opts.model,
      inputTokens: reply.prompt_eval_count,
      outputTokens: reply.eval_count,
      doneReason: reply.done_reason,
      toolCalls: toolCalls.map((c) => c.function.name),
    });
    messages.push(msg);

    if (toolCalls.length === 0) {
      logger.log("final_answer", { turn, chars: msg.content.length });
      return msg.content;
    }

    for (const call of toolCalls) {
      const name = call.function.name;
      const args = parseArgs(call.function.arguments);
      opts.onToolCall?.(name, args);

      const toolStarted = performance.now();
      let result: ToolResult;
      try {
        const toolSignal = AbortSignal.any([runSignal, AbortSignal.timeout(opts.toolTimeoutMs)]);
        result = await registry.call(name, args, toolSignal);
      } catch (err) {
        if (runSignal.aborted) throw err; // the run is over; don't keep going
        // A tool that throws or times out is reported to the model as a failed result instead of
        // ending the run. The model can often recover by trying something else.
        result = { ok: false, text: `Tool "${name}" failed: ${describeError(err)}` };
      }

      logger.log("tool_call", {
        turn,
        tool: name,
        args,
        ok: result.ok,
        ms: Math.round(performance.now() - toolStarted),
        resultChars: result.text.length,
        ...(result.ok ? {} : { error: result.text }),
      });
      opts.onToolResult?.(name, result);
      messages.push({ role: "tool", tool_name: name, content: result.text });
    }
  }

  logger.log("max_turns", { maxTurns: opts.maxTurns });
  throw new MaxTurnsError(`Stopped after ${opts.maxTurns} turns without a final answer.`);
}

// Ollama normally sends arguments as an object, but tolerate a JSON string too.
function parseArgs(raw: Record<string, unknown> | string): Record<string, unknown> {
  if (typeof raw !== "string") return raw ?? {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
