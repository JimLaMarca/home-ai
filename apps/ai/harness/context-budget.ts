import type { Message, ToolSpec } from "./model-client.ts";

/**
 * Room kept free for the model's answer. The longest one in the logs was about 5,100 tokens.
 */
const TOKENS_FOR_ANSWER = 6_000;

/**
 * When something has to go, get down to this share of the limit. Every cut makes the model reread
 * the conversation from that point, so it's better to cut more, less often.
 */
const TRIM_TO_SHARE = 0.7;

/**
 * Tool results shorter than this aren't worth removing.
 */
const WORTH_REMOVING_CHARACTERS = 500;

/**
 * The newest tool results always stay, since the model is probably still using them.
 */
const NEWEST_RESULTS_TO_KEEP = 2;

const SMALLEST_CONTEXT_TOKENS = 8_192;

/**
 * Keeps one conversation from outgrowing the model's context. Without this the runner cuts the
 * conversation itself, and the model can lose the question or its instructions.
 */
export class ContextBudget {
  /**
   * How much the runner may use for the conversation and the answer. Gets smaller after a crash.
   */
  contextTokens: number;
  /**
   * A guess until the first reply says how many tokens the conversation really was. On the low
   * side, so the first guess is that it's bigger than it is.
   */
  #charactersPerToken = 3;

  constructor(contextTokens: number) {
    this.contextTokens = contextTokens;
  }

  /**
   * Learns from a reply how many characters make a token in this conversation.
   *
   * @param characters what countCharacters said about the request
   */
  recordUsage(characters: number, inputTokens: number | undefined): void {
    if (!inputTokens) return;
    this.#charactersPerToken = Math.min(5, Math.max(2, characters / inputTokens));
  }

  /**
   * Uses a smaller context from now on, after the runner ran out of memory or crashed.
   */
  shrink(): void {
    this.contextTokens = Math.max(
      Math.min(this.contextTokens, SMALLEST_CONTEXT_TOKENS),
      Math.floor(this.contextTokens * 0.75),
    );
  }

  /**
   * Makes the conversation fit: first by removing the oldest big tool results, then, if that's not
   * enough, the oldest questions with their answers. The system prompt and the latest question
   * always stay. Changes `messages` in place. Haiku's reasoning goes too, since it's only valid while everything
   * before it stays the same.
   *
   * @returns how many results and messages were removed, or null if it already fit
   */
  trim(messages: Message[], tools: ToolSpec[]): { resultsRemoved: number; messagesRemoved: number } | null {
    const maxCharacters = Math.max(1_000, this.contextTokens - TOKENS_FOR_ANSWER) * this.#charactersPerToken;
    let characters = countCharacters(messages, tools);
    if (characters <= maxCharacters) return null;
    for (const [index, { haikuReply, ...message }] of messages.entries()) if (haikuReply) messages[index] = message;
    characters = countCharacters(messages, tools);

    const target = maxCharacters * TRIM_TO_SHARE;
    let resultsRemoved = 0;
    const resultIndexes = messages.flatMap((message, index) => (message.role === "tool" ? [index] : []));
    for (const index of resultIndexes.slice(0, -NEWEST_RESULTS_TO_KEEP)) {
      if (characters <= target) break;
      const result = messages[index]!;
      if (result.content.length < WORTH_REMOVING_CHARACTERS) continue;
      const note = `(This ${result.tool_name} result was removed to save room. Call the tool again if you need it.)`;
      characters -= result.content.length - note.length;
      messages[index] = { ...result, content: note };
      resultsRemoved++;
    }

    let messagesRemoved = 0;
    while (characters > maxCharacters) {
      const questionIndexes = messages.flatMap((message, index) => (message.role === "user" ? [index] : []));
      const [oldest, next] = questionIndexes;
      if (oldest === undefined || next === undefined) break; // only the latest question is left
      messages.splice(oldest, next - oldest);
      messagesRemoved += next - oldest;
      characters = countCharacters(messages, tools);
    }
    return { resultsRemoved, messagesRemoved };
  }
}

/**
 * How long a request is, counting the tool descriptions too, since the model reads those every time.
 */
export function countCharacters(messages: Message[], tools: ToolSpec[]): number {
  return JSON.stringify(messages).length + JSON.stringify(tools).length;
}
