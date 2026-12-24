import assert from "node:assert/strict";
import { test } from "node:test";
import { ContextBudget, countCharacters } from "../../harness/context-budget.ts";
import type { Message } from "../../harness/model-client.ts";

/**
 * A chat where every question led to one tool result of the given length.
 */
function makeConversation(questions: number, resultLength: number): Message[] {
  const messages: Message[] = [{ role: "system", content: "the rules" }];
  for (let number = 1; number <= questions; number++) {
    messages.push(
      { role: "user", content: `question ${number}` },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "fetch_page", arguments: { url: `page ${number}` } } }],
      },
      { role: "tool", tool_name: "fetch_page", content: "x".repeat(resultLength) },
      { role: "assistant", content: `answer ${number}` },
    );
  }
  return messages;
}

test("a conversation that fits isn't touched", () => {
  const messages = makeConversation(2, 1_000);
  const before = structuredClone(messages);
  assert.equal(new ContextBudget(32_768).trim(messages, []), null);
  assert.deepEqual(messages, before);
});

test("the oldest tool results go first, and the newest two stay", () => {
  const messages = makeConversation(5, 20_000);
  const trimmed = new ContextBudget(32_768).trim(messages, []);
  assert.ok(trimmed && trimmed.resultsRemoved > 0);
  assert.equal(trimmed.messagesRemoved, 0);
  const results = messages.filter((message) => message.role === "tool");
  assert.match(results[0]!.content, /removed to save room/);
  assert.equal(results.at(-1)!.content.length, 20_000);
  assert.equal(results.at(-2)!.content.length, 20_000);
  assert.ok(countCharacters(messages, []) < (32_768 - 6_000) * 3);
});

test("when that's not enough, the oldest questions go, but never the rules or the latest question", () => {
  const messages = makeConversation(4, 60_000);
  const trimmed = new ContextBudget(32_768).trim(messages, []);
  assert.ok(trimmed && trimmed.messagesRemoved > 0);
  assert.equal(messages[0]!.content, "the rules");
  assert.equal(messages[1]!.role, "user"); // no tool result left without its call
  assert.ok(messages.some((message) => message.content === "question 4"));
});

test("it learns how long a token really is", () => {
  const messages = makeConversation(5, 20_000);
  const budget = new ContextBudget(32_768);
  budget.recordUsage(45_000, 10_000); // 4.5 characters per token, so all of it fits after all
  assert.equal(budget.trim(messages, []), null);
});

test("shrinking stops at a size that still works", () => {
  const budget = new ContextBudget(16_384);
  for (let time = 0; time < 5; time++) budget.shrink();
  assert.equal(budget.contextTokens, 8_192);
});
