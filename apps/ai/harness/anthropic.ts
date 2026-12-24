// Talks to Claude Haiku, which runs at Anthropic instead of on this computer. Only chats an admin starts with
// "Use Haiku" come through here.
//
// The conversation is kept in Ollama's shape. The differences here: the system prompt goes separately, each tool call
// has an ID that its result repeats, and the results go back together in one user message. Haiku's own replies have to
// go back exactly as they came, since its reasoning is only valid that way.

import Anthropic from "@anthropic-ai/sdk";
import type { Message, ModelReply, ModelRequest, ToolCall, ToolSpec } from "./model-client.ts";

/**
 * The most Haiku may write in one reply, with its reasoning.
 */
const MAX_REPLY_TOKENS = 16_000;

const USE_HOME_MODEL = "Click New chat to use the home model.";

/**
 * Something went wrong at Anthropic, in words for the user.
 */
export class HaikuError extends Error {
  override name = "HaikuError";
}

/**
 * Sends one request to Haiku.
 *
 * @throws HaikuError if it refuses, can't be reached, or the money ran out
 */
export async function callAnthropic({ settings, messages, tools, signal }: ModelRequest): Promise<ModelReply> {
  // The address and key are always given, so the package never picks up another one from the environment.
  const client = new Anthropic({ baseURL: settings.url, apiKey: settings.apiKey ?? "", authToken: null });
  let reply: Anthropic.Message;
  try {
    reply = await client.messages.create(
      {
        model: settings.name,
        max_tokens: MAX_REPLY_TOKENS,
        cache_control: { type: "ephemeral" }, // rereading the same conversation costs a tenth
        thinking: { type: "adaptive" },
        output_config: { effort: settings.think ? "high" : "medium" },
        system: messages.find((message) => message.role === "system")?.content,
        messages: toAnthropicMessages(messages),
        tools: tools.map(toAnthropicTool),
      },
      { signal },
    );
  } catch (error) {
    if (signal.aborted) throw signal.reason; // stopped or timed out
    throw new HaikuError(explainError(error), { cause: error });
  }
  return readReply(reply);
}

function toAnthropicTool({ function: { name, description, parameters } }: ToolSpec): Anthropic.Tool {
  return { name, description, input_schema: parameters as Anthropic.Tool.InputSchema };
}

/**
 * Turns Haiku's reply into the shape the rest of the harness uses.
 */
function readReply(reply: Anthropic.Message): ModelReply {
  if (reply.stop_reason === "refusal") {
    throw new HaikuError(`Haiku won't answer that one. Try asking it differently. ${USE_HOME_MODEL}`);
  }
  // A tool call that got cut off could have half a list in it, so nothing from a cut-off reply runs.
  if (reply.stop_reason !== "end_turn" && reply.stop_reason !== "tool_use") {
    throw new HaikuError("Haiku's answer got cut off. Try asking for less at once.");
  }
  const toolCalls = reply.content.flatMap((block): ToolCall[] =>
    block.type === "tool_use"
      ? [{ function: { name: block.name, arguments: block.input as Record<string, unknown> } }]
      : [],
  );
  const text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  if (!text.trim() && toolCalls.length === 0) throw new HaikuError("Haiku sent an empty answer. Try asking again.");

  const { usage } = reply;
  return {
    message: {
      role: "assistant",
      content: text,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      haikuReply: reply.content,
    },
    doneReason: reply.stop_reason,
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
  };
}

/**
 * Rewrites the conversation in Anthropic's shape, without the system prompt.
 */
export function toAnthropicMessages(messages: Message[]): Anthropic.MessageParam[] {
  const converted: { role: "user" | "assistant"; content: Anthropic.ContentBlockParam[] }[] = [];
  let waitingIds: string[] = []; // calls that don't have their result yet, in order

  for (const [messageIndex, message] of messages.entries()) {
    if (message.role === "system") continue;
    if (message.role === "assistant") {
      const content = message.haikuReply ?? rebuildReply(message, messageIndex);
      waitingIds = content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []));
      converted.push({ role: "assistant", content });
      continue;
    }
    const block: Anthropic.ContentBlockParam =
      message.role === "tool"
        ? { type: "tool_result", tool_use_id: waitingIds.shift() ?? "", content: message.content }
        : { type: "text", text: message.content };
    // Results, and anything you said on an approval card, go together in one user message.
    const previous = converted.at(-1);
    if (previous?.role === "user") previous.content.push(block);
    else converted.push({ role: "user", content: [block] });
  }
  return converted;
}

/**
 * A reply without Haiku's original: one home-ai wrote itself, or one whose reasoning was dropped to save room.
 */
function rebuildReply(message: Message, messageIndex: number): Anthropic.ContentBlockParam[] {
  const calls = (message.tool_calls ?? []).map(
    ({ function: { name, arguments: input } }, callIndex): Anthropic.ToolUseBlockParam => ({
      type: "tool_use",
      id: `call_${messageIndex}_${callIndex}`,
      name,
      input,
    }),
  );
  return [...(message.content ? [{ type: "text" as const, text: message.content }] : []), ...calls];
}

/**
 * Says what went wrong in plain words, and what to do about it.
 */
function explainError(error: unknown): string {
  if (error instanceof Anthropic.APIConnectionError) {
    return `Can't reach Haiku. Is the internet working? ${USE_HOME_MODEL}`;
  }
  if (!(error instanceof Anthropic.APIError)) return `Haiku didn't work: ${String(error)}`;
  if (ranOutOfMoney(error)) {
    return `Haiku has used up its credits or monthly limit. You can check both at platform.claude.com. ${USE_HOME_MODEL}`;
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return `Anthropic didn't accept the API key. It may have expired. Check HOME_AI_ANTHROPIC_KEY in .env. ${USE_HOME_MODEL}`;
  }
  if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError) {
    return `Haiku is busy or down right now. Try again in a minute. ${USE_HOME_MODEL}`;
  }
  return `Haiku didn't work: ${error.apiMessage ?? error.message}`;
}

/**
 * Whether it's about money. The limit you set yourself and an empty balance have no code of their own, so those two
 * go by Anthropic's wording. If that changes, the user sees Anthropic's own message instead.
 */
function ranOutOfMoney(error: InstanceType<typeof Anthropic.APIError>): boolean {
  return (
    error.type === "billing_error" ||
    error.errorCode === "enforced_spend_limit_reached" ||
    /credit balance|usage limits/i.test(error.apiMessage ?? "")
  );
}
