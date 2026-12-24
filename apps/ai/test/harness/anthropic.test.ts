import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { config } from "../../config.ts";
import { HaikuError, toAnthropicMessages } from "../../harness/anthropic.ts";
import { ContextBudget } from "../../harness/context-budget.ts";
import { callModel, type Message } from "../../harness/model-client.ts";
import { ToolRegistry } from "../../harness/registry.ts";
import { ChatSession } from "../../harness/session.ts";
import { HAIKU_SWITCH_IDS, type HaikuSwitch } from "../../shared/haiku-switches.ts";
import { makeReply, startPretendHaiku } from "./pretend-haiku.ts";

let haiku: Awaited<ReturnType<typeof startPretendHaiku>>;
const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-haiku-"));
const rulesFile = path.join(folder, "rules.md");

before(async () => {
  haiku = await startPretendHaiku();
  writeFileSync(rulesFile, "Always look in Kitchen first.");
});
beforeEach(() => {
  haiku.received.length = 0;
  haiku.replies.length = 0;
});
after(() => {
  haiku.close();
  rmSync(folder, { recursive: true, force: true });
});

const tools = new ToolRegistry().with(
  ["first", "second"].map((name) => ({
    ...{ name, description: "", access: "everyone" as const, haiku: "always" as const, needsApproval: false },
    inputSchema: { type: "object" },
    call: async () => ({ ok: true, text: `${name} ran` }),
  })),
);

function makeSession(canSee: HaikuSwitch[] = HAIKU_SWITCH_IDS): ChatSession {
  return new ChatSession(tools, { ...config, model: haiku.settings, logDir: folder, rulesFile }, "jim", canSee);
}

test("each result goes back with its call, and Haiku's reply goes back exactly as it came", async () => {
  const session = makeSession();
  assert.equal(await session.ask("use first and use second"), "haiku: second ran");
  const [, call, results] = haiku.received[1]!.messages;
  assert.deepEqual(
    call!.content.map((block) => block.type),
    ["thinking", "tool_use", "tool_use"],
  );
  assert.deepEqual(results!.content, [
    { type: "tool_result", tool_use_id: "toolu_0", content: "first ran" },
    { type: "tool_result", tool_use_id: "toolu_1", content: "second ran" },
  ]);
  assert.equal(haiku.received[0]!.authorization, "Bearer pretend-key");
  session.close();
});

test("what's sent before never changes, so Haiku's reasoning stays valid", async () => {
  const session = makeSession();
  await session.ask("use first");
  await session.ask("and then?");
  const [first, , last] = haiku.received;
  assert.deepEqual(last!.messages.slice(0, first!.messages.length), first!.messages);
  assert.equal(last!.system, first!.system);
  assert.deepEqual(last!.tools, first!.tools);
  session.close();
});

test("what you say on an approval card goes with the result, not in a message of its own", () => {
  const messages: Message[] = [
    { role: "user", content: "add garlic" },
    { role: "assistant", content: "", tool_calls: [{ function: { name: "add", arguments: {} } }] },
    { role: "tool", tool_name: "add", content: "Not yet" },
    { role: "user", content: "I have garlic" },
  ];
  const converted = toAnthropicMessages(messages);
  assert.deepEqual(
    converted.map((message) => message.role),
    ["user", "assistant", "user"],
  );
  assert.deepEqual(converted[2]!.content, [
    { type: "tool_result", tool_use_id: "call_1_0", content: "Not yet" },
    { type: "text", text: "I have garlic" },
  ]);
});

test("making room drops the reasoning, since it's no longer valid", () => {
  const bigResult = "x".repeat(40_000);
  const messages: Message[] = [
    { role: "user", content: "hi" },
    ...[1, 2, 3].flatMap((id): Message[] => [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ function: { name: "look", arguments: {} } }],
        haikuReply: makeReply([{ type: "tool_use", id: `toolu_${id}`, name: "look", input: {} }]).content as never,
      },
      { role: "tool", tool_name: "look", content: bigResult },
    ]),
  ];
  assert.ok(new ContextBudget(30_000).trim(messages, []));
  assert.ok(messages.every((message) => !message.haikuReply));
  const converted = toAnthropicMessages(messages);
  const ids = (type: string, key: string) =>
    converted.flatMap(({ content }) =>
      (content as unknown as Record<string, unknown>[])
        .filter((block) => block.type === type)
        .map((block) => block[key]),
    );
  assert.deepEqual(ids("tool_result", "tool_use_id"), ids("tool_use", "id"), "calls and results still match");
});

test("Think harder means more effort", async () => {
  const session = makeSession();
  await session.ask("hard one", {}, undefined, { thinkHarder: true });
  await session.ask("easy one");
  assert.deepEqual(
    haiku.received.map((request) => request.output_config.effort),
    ["high", "medium"],
  );
  session.close();
});

test("your rules only go to Haiku when they're on, and it hears what's off", async () => {
  for (const canSee of [HAIKU_SWITCH_IDS, ["web"] as HaikuSwitch[]]) {
    const session = makeSession(canSee);
    await session.ask("hi");
    session.close();
  }
  const [allOn, onlyWeb] = haiku.received.map((request) => request.system);
  assert.match(allOn!, /look in Kitchen first/);
  assert.doesNotMatch(allOn!, /turned these off/);
  assert.doesNotMatch(onlyWeb!, /look in Kitchen first/);
  assert.match(onlyWeb!, /turned these off.*Calendars, Files/);
});

test("the API key and what was said stay out of the log", async () => {
  const session = makeSession();
  await session.ask("a private question");
  const log = readFileSync(session.logger.file, "utf8");
  assert.match(log, /claude-haiku-5-5/);
  assert.doesNotMatch(log, /pretend-key|private question/);
  session.close();
});

test("problems at Anthropic come out in plain words", async () => {
  const failure = (status: number, type: string, message: string) => ({
    status,
    body: { type: "error", error: { type, message } },
  });
  const cases: [(typeof haiku.replies)[number], RegExp][] = [
    [failure(400, "invalid_request_error", "Your credit balance is too low to access the API"), /used up its credits/],
    [failure(400, "invalid_request_error", "You have reached your specified API usage limits."), /monthly limit/],
    [failure(401, "authentication_error", "invalid x-api-key"), /HOME_AI_ANTHROPIC_KEY/],
    [{ body: makeReply([], "refusal") }, /won't answer/],
    [{ body: makeReply([{ type: "tool_use", id: "a", name: "first", input: {} }], "max_tokens") }, /cut off/],
    [{ body: makeReply([]) }, /empty answer/],
  ];
  const request = { settings: haiku.settings, messages: [{ role: "user" as const, content: "hi" }], tools: [] };
  for (const [reply, expected] of cases) {
    haiku.replies.push(reply);
    await assert.rejects(
      callModel({ ...request, signal: AbortSignal.timeout(5000) }),
      (error) => error instanceof HaikuError && expected.test(error.message),
      String(expected),
    );
  }
});
