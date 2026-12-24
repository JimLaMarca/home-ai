import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { getRequestListener } from "@hono/node-server";
import type { Identity } from "../../../../src/auth/auth.ts";
import { PersonalCalendars } from "../../../../src/calendars/personal-calendars.ts";
import type { ChatEvent, LogResponse, LogsResponse, Status } from "../../api/protocol.ts";
import { type AiApiOptions, createAiApi } from "../../api/ai-api.ts";
import { config } from "../../config.ts";
import { type Tool, ToolRegistry } from "../../harness/registry.ts";
import { serveApi } from "./serve-api.ts";
import { JobEditor } from "../../jobs/job-editor.ts";
import { startPretendModel } from "./pretend-model.ts";

const people: Record<string, Identity> = {
  jim: { required: true, user: "jim", admin: true, apps: null },
  dani: { required: true, user: "dani", admin: false, apps: ["ai"] },
  kid: { required: true, user: "kid", admin: false, apps: ["ai"] },
};

let model: Awaited<ReturnType<typeof startPretendModel>>;
let options: AiApiOptions;
let api: ReturnType<typeof createAiApi>;
let server: http.Server;
let origin = "";
let folder = "";
let changes = 0; // how many times change_list really ran

const makeTool = (name: string, more: Partial<Tool>): Tool => ({
  name,
  description: "",
  inputSchema: { type: "object" },
  access: "everyone",
  needsApproval: false,
  call: async () => ({ ok: true, text: `${name} ran` }),
  ...more,
});
const registry = new ToolRegistry().with([
  makeTool("read_list", {}),
  makeTool("read_files", { access: "admin" }),
  makeTool("change_list", {
    needsApproval: true,
    call: async () => {
      changes++;
      return { ok: true, text: "changed" };
    },
  }),
]);

before(async () => {
  model = await startPretendModel();
  server = http.createServer(
    getRequestListener((request, bindings) => serveApi((user) => people[user]!, api.routes).fetch(request, bindings)),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  model.close();
  server.close().closeAllConnections();
});
beforeEach(() => {
  changes = 0;
  folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-chat-api-"));
  options = {
    tools: registry,
    jobEditor: new JobEditor({ folder, listPeople: async () => [] }),
    calendars: new PersonalCalendars(path.join(folder, "calendars.json")),
    config: {
      ...config,
      model: { ...config.model, api: "ollama", url: model.url },
      logDir: path.join(folder, "logs"),
      jobsFolder: folder,
    },
  };
  api = createAiApi(options);
});
afterEach(() => {
  api.closeAll();
  rmSync(folder, { recursive: true, force: true });
});

function send(user: string, method: string, address: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  return fetch(`${origin}/api${address}`, {
    method,
    signal,
    headers: { "x-test-user": user, "content-type": "application/json" },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
}
const readStatus = async (user: string) => (await (await send(user, "GET", "/status")).json()) as Status;
const readLogs = async (user: string) => (await (await send(user, "GET", "/logs")).json()) as LogsResponse;

/**
 * Sends a message, and gives the answer's events one by one as they come in.
 */
async function* streamChat(user: string, message: string, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
  const response = await send(user, "POST", "/chat", { message }, signal);
  assert.equal(response.status, 200);
  let buffer = "";
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) if (line) yield JSON.parse(line) as ChatEvent;
  }
}

const chat = (user: string, message: string) => Array.fromAsync(streamChat(user, message));

/**
 * Sends a message that needs an OK, and stops reading at the question.
 */
async function askForChange(user: string, signal?: AbortSignal) {
  const stream = streamChat(user, "use change_list", signal);
  for (;;) {
    const { value: event } = await stream.next();
    assert.ok(event, "it asked");
    if (event.type === "approval_request") return { id: event.id, stream };
  }
}

async function waitUntil(isTrue: () => Promise<boolean>): Promise<void> {
  const giveUpAt = Date.now() + 3000;
  while (!(await isTrue())) {
    assert.ok(Date.now() < giveUpAt, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a slow answer keeps sending empty lines, so a proxy doesn't cut it off", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  model.hold();
  const response = await send("dani", "POST", "/chat", { message: "wait" });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal((await reader.read()).value, "\n", "one right away");
  context.mock.timers.tick(20_000);
  assert.equal((await reader.read()).value, "\n");
  model.release();
  assert.match((await reader.read()).value!, /answer: wait/);
  await reader.cancel();
});

test("a chat streams its tool calls, then the answer", async () => {
  assert.deepEqual(await chat("dani", "use read_list"), [
    { type: "tool_call", name: "read_list", args: {} },
    { type: "tool_result", name: "read_list", ok: true },
    { type: "answer", text: "answer: read_list ran", links: [] },
  ]);
  assert.equal((await send("dani", "POST", "/chat", { message: " " })).status, 400);
});

test("people only get the tools they may use", async () => {
  assert.ok((await readStatus("jim")).tools.includes("read_files"));
  assert.ok(!(await readStatus("dani")).tools.includes("read_files"));
  assert.ok(!(await readStatus("dani")).tools.includes("read_calendar"), "that takes Family Hub");
  const events = await chat("dani", "use read_files");
  assert.match(events.at(-1)!.type === "answer" ? (events.at(-1) as { text: string }).text : "", /Unknown tool/);
});

test("only you can answer your own approval", async () => {
  const { id, stream } = await askForChange("dani");
  for (const other of ["jim", "kid"])
    assert.equal((await send(other, "POST", "/approve", { id, decision: "approve" })).status, 404, other);
  assert.equal((await send("dani", "POST", "/approve", { id, decision: "maybe" })).status, 400);
  assert.equal((await send("dani", "POST", "/approve", { id, decision: "change" })).status, 400, "it needs a message");
  assert.equal(changes, 0);

  assert.equal((await send("dani", "POST", "/approve", { id, decision: "approve" })).status, 200);
  const events = await Array.fromAsync(stream);
  assert.deepEqual(events[0], { type: "approval_result", id, outcome: "approved" });
  assert.equal(changes, 1);
  assert.equal((await send("dani", "POST", "/approve", { id, decision: "approve" })).status, 404, "only once");
});

test("everyone has their own chat, with one message at a time", async () => {
  model.hold();
  const waiting = chat("dani", "wait for it");
  await waitUntil(async () => (await readStatus("dani")).busy);
  assert.equal((await send("dani", "POST", "/chat", { message: "hi" })).status, 409);
  assert.equal((await send("dani", "POST", "/new")).status, 409);
  assert.equal((await readStatus("kid")).busy, false);
  assert.deepEqual(await chat("kid", "hi"), [{ type: "answer", text: "answer: hi", links: [] }]);
  model.release();
  assert.equal((await waiting).at(-1)!.type, "answer");
});

test("Stop only stops your own message, and the chat goes on", async () => {
  model.hold();
  const waiting = chat("dani", "wait for it");
  await waitUntil(async () => (await readStatus("dani")).busy);
  await send("kid", "POST", "/stop");
  assert.equal((await readStatus("dani")).busy, true);
  await send("dani", "POST", "/stop");
  assert.match(JSON.stringify(await waiting), /"info","text":"Stopped/);
  model.release();
  assert.equal((await chat("dani", "hi")).at(-1)!.type, "answer");
});

test("New chat starts over", async () => {
  await chat("dani", "hi");
  const { runId } = await readStatus("dani");
  assert.ok(runId);
  assert.equal((await send("dani", "POST", "/new")).status, 200);
  await chat("dani", "hi again");
  assert.notEqual((await readStatus("dani")).runId, runId);
});

test("people see and delete their own logs, and admins everyone's", async () => {
  await chat("dani", "hi");
  await chat("jim", "hi");
  const runId = (await readStatus("dani")).runId!;
  assert.deepEqual(
    (await readLogs("dani")).logs.map((log) => log.user),
    ["dani"],
  );
  assert.deepEqual((await readLogs("jim")).logs.map((log) => log.user).sort(), ["dani", "jim"]);

  assert.equal((await send("kid", "GET", `/logs/${runId}`)).status, 404);
  assert.equal((await send("kid", "DELETE", `/logs/${runId}`)).status, 404);
  assert.equal((await send("dani", "GET", "/logs/..%2F..%2Fsecret")).status, 404);
  const log = (await (await send("jim", "GET", `/logs/${runId}`)).json()) as LogResponse;
  assert.equal(log.events[0]!.event, "run_start");
  assert.doesNotMatch(JSON.stringify(log), /answer: hi/, "what was said isn't in it");

  assert.equal((await send("dani", "DELETE", `/logs/${runId}`)).status, 409, "that chat is still open");
  await send("dani", "POST", "/new");
  assert.equal((await send("dani", "DELETE", `/logs/${runId}`)).status, 200);
  assert.equal((await send("dani", "GET", `/logs/${runId}`)).status, 404);
});

test("the Changes tab shows what you approved, and admins see everyone's", async () => {
  const { id, stream } = await askForChange("dani");
  await send("dani", "POST", "/approve", { id, decision: "approve" });
  await Array.fromAsync(stream);
  const list = async (user: string) =>
    ((await (await send(user, "GET", "/changes")).json()) as { changes: { tool: string }[] }).changes;
  assert.deepEqual(
    (await list("dani")).map((change) => change.tool),
    ["change_list"],
  );
  assert.equal((await list("jim")).length, 1);
  assert.equal((await list("kid")).length, 0);
});

test("closing the page while it waits for your OK changes nothing, and frees the chat", async () => {
  const page = new AbortController();
  await askForChange("dani", page.signal);
  page.abort();
  await waitUntil(async () => !(await readStatus("dani")).busy);
  assert.equal(changes, 0);
});

test("closing the page before it needs your OK frees the chat too", async () => {
  model.hold();
  const page = new AbortController();
  const waiting = chatUntilClosed("wait, then use change_list", page.signal);
  await waitUntil(async () => (await readStatus("dani")).busy);
  page.abort();
  await waiting;
  await new Promise((resolve) => setTimeout(resolve, 50)); // for the server to notice
  model.release();
  await waitUntil(async () => !(await readStatus("dani")).busy);
  assert.equal(changes, 0);
});

async function chatUntilClosed(message: string, signal: AbortSignal): Promise<void> {
  await assert.rejects(Array.fromAsync(streamChat("dani", message, signal)), { name: "AbortError" });
}

test("a chat only ends after a quiet while, and then the next message starts a new one", async () => {
  api.closeAll();
  api = createAiApi({ ...options, config: { ...options.config, runCapMs: 150 } });
  await chat("dani", "hi");
  const { runId } = await readStatus("dani");
  for (let message = 0; message < 4; message++) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    await chat("dani", "still here");
  }
  assert.equal((await readStatus("dani")).runId, runId, "each message starts the clock over");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal((await chat("dani", "back again"))[0]!.type, "info");
  assert.notEqual((await readStatus("dani")).runId, runId);
});

test("just opening the page doesn't start a chat", async () => {
  assert.equal((await readStatus("dani")).runId, null);
  await readLogs("dani");
  await send("dani", "POST", "/new");
  assert.ok(!existsSync(path.join(folder, "logs")) || readdirSync(path.join(folder, "logs")).length === 0);
});
