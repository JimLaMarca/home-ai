// Measures model setups on your own kind of questions:
//   npm run bench -- baseline gemma-24k          one after the other
//   npm run bench -- baseline --only=page        only questions whose ID contains "page"
//   npm run bench -- gemma-pick --hard            the harder questions instead of the usual ones
//   npm run bench -- gemma-24k --soak            one very long chat, then two chats at once
//
// See README.md in this folder.

import { fork } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { config as appConfig } from "../apps/ai/config.ts";
import { callModel, type ModelSettings } from "../apps/ai/harness/model-client.ts";
import type { ToolRegistry } from "../apps/ai/harness/registry.ts";
import { ChatSession } from "../apps/ai/harness/session.ts";
import { startToolServer } from "../apps/ai/harness/tool-server.ts";
import { findProblems, type Question, type ToolCallRecord } from "./checks.ts";
import { configs, type BenchConfig } from "./configs.ts";
import { makeReplayTools } from "./replay-tools.ts";
import { startRunner } from "./runners.ts";
import type { Sample } from "./sampler.ts";
import { summarize } from "./summary.ts";

const privateFolder = path.join(import.meta.dirname, "private");
const resultsFolder = path.join(import.meta.dirname, "results");
const COOL_DOWN_MS = 60_000;

export type ModelCallRecord = { ms: number; loadMs?: number; promptMs?: number; outputMs?: number; inputTokens?: number; outputTokens?: number };
export type QuestionResult = { id: string; kind: string; wallMs: number; answer: string; error?: string; problems: string[]; calls: ToolCallRecord[]; modelCalls: ModelCallRecord[]; trimmed: number };
export type ConfigResult = { name: string; config: BenchConfig; startedAt: string; stoppedEarly?: string; questions: QuestionResult[]; samples: Sample[] };

const names = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const only = process.argv.find((argument) => argument.startsWith("--only="))?.slice("--only=".length);
const soak = process.argv.includes("--soak");
const unknown = names.filter((name) => !configs[name]);
if (names.length === 0 || unknown.length > 0) {
  console.error(`${unknown.length ? `Unknown: ${unknown.join(", ")}. ` : ""}Pick from: ${Object.keys(configs).join(", ")}`);
  process.exit(1);
}
const questionsFile = path.join(privateFolder, "questions.json");
if (!existsSync(questionsFile)) {
  console.error("Write your questions in bench/private/questions.json first. bench/questions.example.json shows how.");
  process.exit(1);
}
const questionLists = JSON.parse(readFileSync(questionsFile, "utf8")) as { questions: Question[]; hard?: Question[]; soakPages: string[] };
const { soakPages } = questionLists;
const hard = process.argv.includes("--hard");
const questions = hard ? (questionLists.hard ?? []) : questionLists.questions;

for (const [index, name] of names.entries()) {
  if (index > 0) await sleep(COOL_DOWN_MS);
  const result = await measureConfig(name, configs[name]!);
  const file = path.join(resultsFolder, `${name}${soak ? "-soak" : ""}${hard ? "-hard" : ""}-${result.startedAt.replace(/[:.]/g, "-")}.json`);
  if (!only) writeFileSync(file, JSON.stringify(result, null, 1));
  console.log(summarize(result));
}
process.exit(0);

/**
 * Starts the runner, asks every question, and records what happened and how much memory it took.
 */
async function measureConfig(name: string, config: BenchConfig): Promise<ConfigResult> {
  mkdirSync(resultsFolder, { recursive: true });
  const startedAt = new Date().toISOString();
  const samplesFile = path.join(resultsFolder, `${name}-samples.jsonl`);
  writeFileSync(samplesFile, "");

  const maxResultCharacters = config.maxResultCharacters ?? appConfig.maxResultCharacters;
  const toolServer = await startToolServer({ ...appConfig, maxResultCharacters });
  const visitable = [...questions.flatMap((question) => question.messages), ...soakPages].join(" ");
  const canVisit = (url: string) => visitable.includes(url.split("#")[0]!);
  const tools = makeReplayTools(toolServer.registry, path.join(privateFolder, `recordings-${maxResultCharacters}.json`), canVisit);
  const runner = await startRunner(config, path.join(resultsFolder, `${name}-runner.log`), path.join(privateFolder, "omlx"));

  const result: ConfigResult = { name, config, startedAt, questions: [], samples: [] };
  const emergencyStop = new AbortController();
  const sampler = fork(path.join(import.meta.dirname, "sampler.ts"), [String(runner.pid), samplesFile]);
  sampler.on("message", (message: { stop: string }) => {
    result.stoppedEarly ??= message.stop;
    emergencyStop.abort(new Error(`Stopped: ${message.stop}.`));
    void runner.stop(); // frees the memory right away
  });

  const model: ModelSettings = { api: runner.api, url: runner.url, name: config.model, contextTokens: config.contextTokens, think: config.think, temperature: 0 };
  try {
    // Load the model first, so its loading time doesn't count toward the first question.
    await callModel({ settings: model, messages: [{ role: "user", content: "Say hi." }], tools: [], signal: AbortSignal.any([emergencyStop.signal, AbortSignal.timeout(300_000)]) });
    if (soak) await runSoak();
    else {
      for (const question of questions.filter(({ id }) => !only || id.includes(only))) {
        if (emergencyStop.signal.aborted) break;
        await askAndRecord(question);
      }
    }
  } catch (error) {
    result.stoppedEarly ??= String(error);
  } finally {
    sampler.disconnect();
    await runner.stop();
    await toolServer.close();
  }
  result.samples = readFileSync(samplesFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((sample) => sample.pressure);
  return result;

  async function askAndRecord(question: Question, session = openSession(model, tools)): Promise<void> {
    const questionResult = await askQuestion(question, session, tools, emergencyStop.signal);
    result.questions.push(questionResult);
    const note = questionResult.error ?? questionResult.problems.join("; ");
    console.log(`  ${name} · ${question.id}: ${(questionResult.wallMs / 1000).toFixed(0)} s${note ? ` · ${note}` : ""}`);
  }

  /**
   * The hard cases: a chat that keeps reading long pages until it doesn't fit, then two people
   * chatting at the same time.
   */
  async function runSoak(): Promise<void> {
    const longChat = openSession(model, tools);
    for (const [index, page] of [...soakPages, ...soakPages].entries()) {
      if (emergencyStop.signal.aborted) return;
      const message = index < soakPages.length ? `Read ${page} and tell me the main points in three sentences.` : `Remind me what ${page} was about, in one sentence.`;
      await askAndRecord({ id: `long-chat-${index + 1}`, kind: "soak", messages: [message], rubric: "" }, longChat);
    }
    const askAll = async (someQuestions: Question[]) => {
      const session = openSession(model, tools);
      for (const question of someQuestions) if (!emergencyStop.signal.aborted) await askAndRecord(question, session);
    };
    // Every other question, split between them, so each person gets a mix of quick and slow ones.
    const [firstPerson, secondPerson] = [0, 1].map((start) => questions.filter((_, index) => index % 4 === start * 2));
    await Promise.all([askAll(firstPerson!), askAll(secondPerson!)]);
  }
}

function openSession(model: ModelSettings, tools: ToolRegistry): ChatSession {
  // Four minutes instead of three per call: slow is a result here, not a failure.
  return new ChatSession(tools, { ...appConfig, model, modelTimeoutMs: 240_000, runCapMs: 3 * 60 * 60_000, logDir: path.join(resultsFolder, "logs") });
}

/**
 * Asks one question the way the web page does, through the real agent loop.
 */
async function askQuestion(question: Question, session: ChatSession, tools: ToolRegistry, stopSignal: AbortSignal): Promise<QuestionResult> {
  const calls: ToolCallRecord[] = [];
  const logLinesBefore = readLog(session).length;
  const stop = () => session.stop();
  stopSignal.addEventListener("abort", stop);
  const startedAt = performance.now();
  let answer = "";
  let error: string | undefined;
  try {
    for (const message of question.messages) {
      answer = await session.ask(message, {
        onToolCall: (name, args) => calls.push({ name, args, needsApproval: tools.needsApproval(name) }),
        onToolResult: (_name, toolResult) => (calls.at(-1)!.result = toolResult),
        onApprovalNeeded: async () => question.approval ?? "approve",
      });
    }
  } catch (caught) {
    error = String(caught);
  } finally {
    stopSignal.removeEventListener("abort", stop);
  }
  const wallMs = performance.now() - startedAt;
  const events = readLog(session).slice(logLinesBefore);
  return {
    id: question.id,
    kind: question.kind,
    wallMs,
    answer,
    error,
    problems: error ? [] : findProblems(question, answer, calls),
    calls,
    modelCalls: events.filter((event) => event.event === "model_call"),
    trimmed: events.filter((event) => event.event === "context_trimmed").length,
  };
}

function readLog(session: ChatSession): Array<Record<string, any> & ModelCallRecord> {
  return readFileSync(session.logger.file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}
