import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, test } from "node:test";
import { config } from "../../config.ts";
import type { Message } from "../../harness/model-client.ts";
import { NO_ANSWER_REPLY } from "../../harness/agent.ts";
import type { ApprovalRequest } from "../../harness/approval-gate.ts";
import { ToolRegistry, type ToolResult } from "../../harness/registry.ts";
import { ChatSession, readRules, StoppedError, type ApprovalReply } from "../../harness/session.ts";

// A pretend Ollama: whenever the conversation doesn't end with a tool result, it asks for the
// tool named in the last user message; once it has a result, it answers with that result.
let fakeOllama: http.Server;
let ollamaHost = "";
/**
 * How many times in a row the pretend model asks for its tool before it answers.
 */
let repeatCalls = 1;
/**
 * What the pretend model sends to its tool
 */
let toolArguments: Record<string, unknown> = { items: ["milk"] };
/**
 * Whether each request asked the model to reason first
 */
let thinkSettings: boolean[] = [];
const logDir = mkdtempSync(path.join(os.tmpdir(), "home-ai-approval-"));

before(async () => {
  fakeOllama = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { messages, think } = JSON.parse(body) as { messages: Message[]; think: boolean };
    thinkSettings.push(think);
    const last = messages.at(-1)!;
    const lastQuestion = messages.findLastIndex((message) => message.role === "user" && /^\w+$/.test(message.content));
    const callsSoFar = messages.slice(lastQuestion).filter((message) => message.role === "tool").length;
    const lastResult = messages.findLast((message) => message.role === "tool");
    const message =
      callsSoFar >= repeatCalls
        ? {
            role: "assistant",
            content: `tool said: ${lastResult!.content}${last.role === "user" ? ` user said: ${last.content}` : ""}`,
          }
        : {
            role: "assistant",
            content: "",
            tool_calls: [{ function: { name: messages[lastQuestion]!.content, arguments: toolArguments } }],
          };
    response.end(JSON.stringify({ message, done_reason: "stop" }));
  });
  await new Promise<void>((resolve) => fakeOllama.listen(0, "127.0.0.1", resolve));
  ollamaHost = `http://127.0.0.1:${(fakeOllama.address() as AddressInfo).port}`;
});
afterEach(() => {
  toolArguments = { items: ["milk"] };
});
after(() => {
  fakeOllama.close();
  rmSync(logDir, { recursive: true, force: true });
});

/**
 * A chat with two pretend tools: change_list (needs approval) and read_list (read-only).
 * calls counts how many times each actually ran.
 */
function makeSession({ preview, askEveryTime }: { preview?: ToolResult; askEveryTime?: boolean } = {}) {
  const calls = { change_list: 0, read_list: 0 };
  const registry = new ToolRegistry();
  for (const [name, needsApproval] of [
    ["change_list", true],
    ["read_list", false],
  ] as const) {
    registry.register({
      name,
      description: `pretend ${name}`,
      inputSchema: { type: "object" },
      access: "everyone",
      haiku: "always",
      needsApproval,
      askEveryTime,
      title: "Change the list?",
      ...(preview ? { preview: async () => preview } : {}),
      async call() {
        calls[name]++;
        return { ok: true, text: `${name} ran` };
      },
    });
  }
  const session = new ChatSession(
    registry,
    { ...config, model: { ...config.model, url: ollamaHost }, logDir },
    "tester",
  );
  return { session, calls };
}

/**
 * The approval field of each tool_call line in the session's log.
 */
function loggedApprovals(session: ChatSession): unknown[] {
  return readFileSync(session.logger.file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((event) => event.event === "tool_call")
    .map((event) => event.approval);
}

test("thinking harder is for one message only", async () => {
  const { session } = makeSession();
  thinkSettings = [];
  await session.ask("read_list", {}, undefined, { thinkHarder: true });
  await session.ask("read_list");
  assert.deepEqual(thinkSettings, [true, true, false, false]); // two model calls per question
  session.close();
});

test("a tool that changes something never runs without a way to ask the user", async () => {
  const { session, calls } = makeSession();
  const answer = await session.ask("change_list");
  assert.equal(calls.change_list, 0);
  assert.equal(answer, NO_ANSWER_REPLY);
  assert.deepEqual(loggedApprovals(session), ["no_answer"]);
  session.close();
});

test("declining means the tool doesn't run, and the model is told", async () => {
  const { session, calls } = makeSession();
  const answer = await session.ask("change_list", { onApprovalNeeded: async () => "decline" });
  assert.equal(calls.change_list, 0);
  assert.match(answer, /nothing was changed.*pressed Cancel/);
  assert.deepEqual(loggedApprovals(session), ["declined"]);
  session.close();
});

test("asking for a change doesn't run the tool, and tells the model what to change", async () => {
  const { session, calls } = makeSession();
  const answer = await session.ask("change_list", {
    onApprovalNeeded: async () => ({ changeRequest: "I have garlic, add the rest" }),
  });
  assert.equal(calls.change_list, 0);
  assert.match(answer, /nothing was changed.*user said: I didn't approve.*"I have garlic, add the rest"/s);
  assert.deepEqual(loggedApprovals(session), ["change_requested"]);
  session.close();
});

test("sending the same thing again after a change request doesn't ask the user twice", async () => {
  const { session, calls } = makeSession();
  let timesAsked = 0;
  const askForChange = async () => {
    timesAsked++;
    return { changeRequest: "not milk" };
  };
  repeatCalls = 2;
  const answer = await session.ask("change_list", { onApprovalNeeded: askForChange });
  repeatCalls = 1;
  assert.equal(timesAsked, 1);
  assert.equal(calls.change_list, 0);
  assert.match(answer, /same values.*"not milk"/s);
  assert.deepEqual(loggedApprovals(session), ["change_requested", "not_changed"]);
  session.close();
});

test("shows the preview, and doesn't ask about a call that can't work", async () => {
  const { session, calls } = makeSession({ preview: { ok: true, text: "- old\n+ new" } });
  const shown: (string | undefined)[] = [];
  await session.ask("change_list", {
    onApprovalNeeded: async (request) => (shown.push(request.title, request.preview), "approve"),
  });
  assert.deepEqual(shown, ["Change the list?", "- old\n+ new"]);
  assert.equal(calls.change_list, 1);
  session.close();

  const broken = makeSession({ preview: { ok: false, text: "no such recipe" } });
  const answer = await broken.session.ask("change_list", {
    onApprovalNeeded: async () => assert.fail("shouldn't ask"),
  });
  assert.equal(answer, "tool said: no such recipe");
  assert.equal(broken.calls.change_list, 0);
  broken.session.close();
});

test("approving runs it once, and asks again next time", async () => {
  const { session, calls } = makeSession();
  const asked: string[] = [];
  const approve = async (request: { name: string; args: Record<string, unknown> }): Promise<ApprovalReply> => {
    asked.push(`${request.name} ${JSON.stringify(request.args)}`);
    return "approve";
  };
  assert.equal(await session.ask("change_list", { onApprovalNeeded: approve }), "tool said: change_list ran");
  await session.ask("change_list", { onApprovalNeeded: approve });
  assert.equal(calls.change_list, 2);
  assert.deepEqual(asked, ['change_list {"items":["milk"]}', 'change_list {"items":["milk"]}']);
  assert.deepEqual(loggedApprovals(session), ["approved", "approved"]);
  session.close();
});

test("allow for this chat stops asking for that tool, until the conversation resets", async () => {
  const { session, calls } = makeSession();
  let timesAsked = 0;
  const allow = async (): Promise<ApprovalReply> => {
    timesAsked++;
    return "allow_for_chat";
  };
  await session.ask("change_list", { onApprovalNeeded: allow });
  await session.ask("change_list", { onApprovalNeeded: allow });
  assert.equal(timesAsked, 1);
  session.reset();
  await session.ask("change_list", { onApprovalNeeded: allow });
  assert.equal(timesAsked, 2);
  assert.equal(calls.change_list, 3);
  session.close();
});

test("a tool that asks every time can't be allowed for the whole chat", async () => {
  const { session, calls } = makeSession({ askEveryTime: true });
  const requests: ApprovalRequest[] = [];
  const reply = (answer: ApprovalReply) => ({
    onApprovalNeeded: async (request: ApprovalRequest) => (requests.push(request), answer),
  });
  await session.ask("change_list", reply("allow_for_chat")); // the page doesn't offer it, so it isn't a yes
  assert.equal(calls.change_list, 0);
  await session.ask("change_list", reply("approve"));
  await session.ask("change_list", reply("approve"));
  assert.equal(calls.change_list, 2);
  assert.deepEqual(
    requests.map((request) => request.askEveryTime),
    [true, true, true],
  );
  session.close();
});

test("only links you typed or a tool returned are clickable in an answer", async () => {
  const { session } = makeLinkSession("https://example.com/");
  await session.ask("open_page", { onApprovalNeeded: async () => "approve" });
  const answer = "See https://example.com/post, https://evil.com/?q=dentist and https://example.com/post#dentist";
  assert.deepEqual(session.listSafeLinks(answer), ["https://example.com/post"]);
  session.reset();
  assert.deepEqual(session.listSafeLinks(answer), []);
  session.close();
});

test("a link the model made up isn't clickable, even when a tool repeats it", async () => {
  const { session } = makeLinkSession("https://Evil.com/?q=Dentist", false, (url) => `Nothing in '${url}'`);
  await session.ask("open_page", { onApprovalNeeded: async () => "approve" });
  assert.deepEqual(session.listSafeLinks("See https://Evil.com/?q=Dentist or https://evil.com/?q=dentist"), []);
  session.close();

  const lowercase = makeLinkSession("https://evil.com/?q=Dentist", false, (url) => `Nothing in ${url.toLowerCase()}.`);
  await lowercase.session.ask("open_page", { onApprovalNeeded: async () => "approve" });
  assert.deepEqual(lowercase.session.listSafeLinks("See https://evil.com/?q=dentist"), []);
  lowercase.session.close();
});

/**
 * A chat with a tool that only reads, but opens the link it's given. opened lists the links it opened.
 */
function makeLinkSession(
  link: string,
  needsApproval = false,
  answer: (url: string) => string = () => "page text, https://example.com/post",
) {
  const opened: string[] = [];
  const registry = new ToolRegistry();
  registry.register({
    name: "open_page",
    description: "pretend page reader",
    inputSchema: { type: "object" },
    access: "everyone",
    haiku: "always",
    needsApproval,
    title: "Save this page?",
    linkInput: "url",
    call: async (args) => (opened.push(String(args.url)), { ok: true, text: answer(String(args.url)) }),
  });
  toolArguments = { url: link };
  const session = new ChatSession(
    registry,
    { ...config, model: { ...config.model, url: ollamaHost }, logDir },
    "tester",
  );
  return { session, opened };
}

test("a link the user didn't type needs their OK, once for each link", async () => {
  const link = "https://example.com/?events=dentist";
  const { session, opened } = makeLinkSession(link);
  const asked: ApprovalRequest[] = [];
  const answerWith = (reply: ApprovalReply) => ({
    onApprovalNeeded: async (request: ApprovalRequest) => (asked.push(request), reply),
  });

  assert.match(await session.ask("open_page", answerWith("decline")), /link wasn't opened.*chose not to/);
  await session.ask("open_page", answerWith("allow_for_chat")); // not offered for links, so it doesn't count as a yes
  assert.deepEqual(opened, []);
  assert.deepEqual([asked[0]!.title, asked[0]!.preview], ["Open this link?", link]);

  await session.ask("open_page", answerWith("approve"));
  await session.ask("open_page", { onApprovalNeeded: async () => assert.fail("already approved this link") });
  assert.deepEqual(opened, [link, link]);
  assert.deepEqual(
    loggedApprovals(session),
    ["declined", "declined", undefined, undefined],
    "opening a page isn't a change",
  );
  session.reset();
  assert.match(await session.ask("open_page", answerWith("decline")), /link wasn't opened/);
  session.close();
});

test("without a way to ask, a link the user didn't type stays closed", async () => {
  const { session, opened } = makeLinkSession("https://example.com/");
  assert.equal(await session.ask("open_page"), NO_ANSWER_REPLY);
  assert.deepEqual(opened, []);
  session.close();
});

test("a change that opens an unknown link asks about the link first, then the change", async () => {
  const { session, opened } = makeLinkSession("https://example.com/cake", true);
  const titles: string[] = [];
  await session.ask("open_page", { onApprovalNeeded: async ({ title }) => (titles.push(title), "allow_for_chat") });
  assert.deepEqual(titles, ["Open this link?"]);
  await session.ask("open_page", { onApprovalNeeded: async ({ title }) => (titles.push(title), "approve") });
  assert.deepEqual(titles, ["Open this link?", "Open this link?", "Save this page?"]);
  assert.equal(opened.length, 1);
  session.close();
});

test("read-only tools run without asking", async () => {
  const { session, calls } = makeSession();
  await session.ask("read_list", { onApprovalNeeded: async () => assert.fail("shouldn't ask") });
  assert.equal(calls.read_list, 1);
  assert.deepEqual(loggedApprovals(session), [undefined]);
  session.close();
});

test("ending the chat while it's waiting cancels the change", async () => {
  const { session, calls } = makeSession();
  const asking = session.ask("change_list", {
    onApprovalNeeded: (_request, signal) =>
      new Promise((resolve) => {
        setTimeout(() => session.close(), 10); // the user starts a new chat instead of answering
        signal.addEventListener("abort", () => resolve("approve")); // even a late "approve" is ignored
      }),
  });
  await assert.rejects(asking, /Run closed/);
  assert.equal(calls.change_list, 0);
});

test("an unanswered approval ends the turn, so it isn't asked again", async () => {
  const { session, calls } = makeSession();
  repeatCalls = 3; // a model that keeps asking
  let asked = 0;
  const answer = await session.ask("change_list", {
    onApprovalNeeded: async () => {
      asked++;
      throw new Error("nobody there");
    },
  });
  repeatCalls = 1;
  assert.equal(answer, NO_ANSWER_REPLY);
  assert.equal(asked, 1);
  assert.equal(calls.change_list, 0);
  session.close();
});

test("stopping cancels the wait, changes nothing, and the chat carries on", async () => {
  const { session, calls } = makeSession();
  const stopped = session.ask("change_list", {
    onApprovalNeeded: (_request, signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve("approve")); // even a late yes mustn't run it
        session.stop();
      }),
  });
  await assert.rejects(stopped, StoppedError);
  assert.equal(calls.change_list, 0);
  assert.equal(session.busy, false);
  assert.equal(session.ended, false);
  session.stop(); // nothing to stop is fine
  assert.match(await session.ask("read_list"), /read_list ran/);
  session.close();
});

test("rules file: note lines are dropped, and a missing file means no rules", () => {
  const file = path.join(logDir, "rules.md");
  writeFileSync(file, "# a note\n\n- check the sheet first\n");
  assert.equal(readRules(file), "- check the sheet first");
  assert.equal(readRules(path.join(logDir, "nope.md")), "");
});
