import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { config } from "../../config.ts";
import { callModel, RunnerDownError, type Message, type ModelSettings } from "../../harness/model-client.ts";
import { toOpenAiMessages } from "../../harness/openai.ts";
import { type Tool, ToolRegistry } from "../../harness/registry.ts";
import { ChatSession } from "../../harness/session.ts";

type PretendReply = { status?: number; body: unknown };
type ReceivedRequest = { path: string; body: any };

// A pretend model server: sends the queued replies in order, and keeps what it was asked.
let server: http.Server;
let url = "";
let replies: PretendReply[] = [];
let received: ReceivedRequest[] = [];
const logDir = mkdtempSync(path.join(os.tmpdir(), "home-ai-model-"));

before(async () => {
  server = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    received.push({ path: request.url!, body: JSON.parse(body) });
    const reply = replies.shift()!;
    response.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  replies = [];
  received = [];
});
after(() => {
  server.close();
  rmSync(logDir, { recursive: true, force: true });
});

const crash: PretendReply = {
  status: 500,
  body: { error: "model runner has unexpectedly stopped, this may be due to resource limitations" },
};
const ollamaAnswer: PretendReply = {
  body: {
    message: { role: "assistant", content: "hello" },
    done_reason: "stop",
    prompt_eval_count: 10,
    eval_count: 2,
    prompt_eval_duration: 2e9,
  },
};

function makeSettings(api: ModelSettings["api"]): ModelSettings {
  return { api, url, name: "pretend", contextTokens: 16_000 };
}

function makeSession(): ChatSession {
  return new ChatSession(new ToolRegistry(), { ...config, model: makeSettings("ollama"), logDir });
}

test("Ollama gets the context size with every request", async () => {
  replies = [ollamaAnswer];
  const reply = await callModel({
    settings: makeSettings("ollama"),
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(received[0]!.path, "/api/chat");
  assert.equal(received[0]!.body.options.num_ctx, 16_000);
  assert.equal(reply.message.content, "hello");
  assert.equal(reply.inputTokens, 10);
  assert.equal(reply.timing?.promptMs, 2_000);
});

test("the OpenAI format reads tool calls, answers and token counts", async () => {
  replies = [
    {
      body: {
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "x", type: "function", function: { name: "get_time", arguments: '{"zone":"here"}' } }],
            },
          },
        ],
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      },
    },
  ];
  const reply = await callModel({
    settings: makeSettings("openai"),
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(received[0]!.path, "/v1/chat/completions");
  assert.equal(reply.message.content, "");
  assert.deepEqual(reply.message.tool_calls, [{ function: { name: "get_time", arguments: '{"zone":"here"}' } }]);
  assert.equal(reply.inputTokens, 7);
});

test("the OpenAI format ties each result to its call", () => {
  const conversation: Message[] = [
    { role: "user", content: "two things" },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        { function: { name: "first", arguments: { a: 1 } } },
        { function: { name: "second", arguments: {} } },
      ],
    },
    { role: "tool", tool_name: "first", content: "one" },
    { role: "tool", tool_name: "second", content: "two" },
  ];
  const [, call, firstResult, secondResult] = toOpenAiMessages(conversation);
  assert.equal(call!.tool_calls![0]!.function.arguments, '{"a":1}');
  assert.equal(firstResult!.tool_call_id, call!.tool_calls![0]!.id);
  assert.equal(secondResult!.tool_call_id, call!.tool_calls![1]!.id);
});

test("only a crash counts as the runner being down", async () => {
  const request = { settings: makeSettings("ollama"), messages: [], tools: [], signal: AbortSignal.timeout(5_000) };
  replies = [crash, { status: 404, body: { error: "model 'pretend' not found" } }];
  await assert.rejects(callModel(request), RunnerDownError);
  await assert.rejects(
    callModel(request),
    (error) => !(error instanceof RunnerDownError) && /not found/.test(String(error)),
  );
});

test("thinking harder is for one message only", async () => {
  const session = new ChatSession(new ToolRegistry(), {
    ...config,
    model: { ...makeSettings("ollama"), think: false },
    logDir,
  });
  replies = [ollamaAnswer, ollamaAnswer];
  await session.ask("hard one", {}, undefined, { thinkHarder: true });
  await session.ask("easy one");
  assert.deepEqual(
    received.map((request) => request.body.think),
    [true, false],
  );
  session.close();
});

test("after a crash it tries once more with a smaller context, and keeps that size", async () => {
  const session = makeSession();
  replies = [crash, ollamaAnswer, ollamaAnswer];
  assert.equal(await session.ask("hi"), "hello");
  await session.ask("again");
  assert.deepEqual(
    received.map((request) => request.body.options.num_ctx),
    [16_000, 12_000, 12_000],
  );
  assert.match(readFileSync(session.logger.file, "utf8"), /"event":"model_retry"/);
  session.close();
});

test("a second crash gives a clear message, and the chat still works afterwards", async () => {
  const session = makeSession();
  replies = [crash, crash, ollamaAnswer];
  await assert.rejects(session.ask("lost question"), /out of memory.*Close some apps/);
  assert.equal(await session.ask("hi"), "hello");
  assert.doesNotMatch(JSON.stringify(received.at(-1)!.body.messages), /lost question/);
  session.close();
});

/**
 * The pretend model asks for this tool every time.
 */
const toolCall: PretendReply = {
  body: {
    message: { role: "assistant", content: "", tool_calls: [{ function: { name: "look_up", arguments: {} } }] },
    done_reason: "stop",
  },
};

function makeLookUpTool(call: Tool["call"]): ToolRegistry {
  const tool = {
    name: "look_up",
    description: "",
    access: "everyone",
    haiku: "always",
    needsApproval: false,
    inputSchema: {},
  } as const;
  return new ToolRegistry().with([{ ...tool, call }]);
}

test("the model hears about a tool that fails or takes too long, and can still answer", async () => {
  const failures: [Tool["call"], RegExp][] = [
    [() => Promise.reject(new Error("it broke, for this test")), /it broke, for this test/],
    [() => new Promise(() => {}), /time/i],
  ];
  for (const [call, expected] of failures) {
    [replies, received] = [[toolCall, ollamaAnswer], []];
    const tools = makeLookUpTool(call);
    const session = new ChatSession(tools, { ...config, logDir, toolTimeoutMs: 50, model: makeSettings("ollama") });
    assert.equal(await session.ask("hi", {}, tools), "hello");
    assert.match(received[1]!.body.messages.at(-1).content, expected);
    session.close();
  }
});

test("a model that keeps calling tools gets stopped", async () => {
  replies = Array.from({ length: 10 }, () => structuredClone(toolCall));
  const tools = makeLookUpTool(async () => ({ ok: true, text: "found" }));
  const session = new ChatSession(tools, { ...config, logDir, maxTurns: 3, model: makeSettings("ollama") });
  await assert.rejects(session.ask("hi", {}, tools), /Stopped after 3 turns/);
  assert.equal(received.length, 3);
  session.close();
});
