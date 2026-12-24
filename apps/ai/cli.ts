// The terminal chat: start the tool server, open a session, then read a line, ask, print.
// One process = one session = one run (one run ID, one log file, one time cap).

import path from "node:path";
import readline from "node:readline/promises";
import { config } from "./config.ts";
import { startLogCleanup } from "./harness/log-cleanup.ts";
import type { ApprovalRequest } from "./harness/agent.ts";
import { describeError } from "./harness/logger.ts";
import { ChatSession, type ApprovalReply } from "./harness/session.ts";
import { startToolServer } from "./harness/tool-server.ts";
import { describeCalendarDate } from "./shared/calendar-date.ts";

let tools;
try {
  tools = await startToolServer(config);
} catch (error) {
  console.error(`[fatal] could not start the tool server: ${describeError(error)}`);
  process.exit(1);
}
startLogCleanup(config.logDir, config.logKeepDays);
const session = new ChatSession(tools.registry, config);

/**
 * Asks in the terminal whether a tool that changes something may run, or a link may be opened.
 *
 * @param signal gives up (counts as no) when the wait times out or the run ends
 * @returns the user's decision
 */
async function askForApproval(
  { title, args, preview, link }: ApprovalRequest,
  signal: AbortSignal,
): Promise<ApprovalReply> {
  console.log(`\n  ⚠ ${title}`);
  if (preview) console.log(preview.replace(/^/gm, "    "));
  for (const [key, value] of preview ? [] : Object.entries(args)) {
    const lines = Array.isArray(value)
      ? value.map((entry) => `      - ${String(entry)}`)
      : [`      ${describeCalendarDate(String(value))}`];
    console.log(`    ${key}:\n${lines.join("\n")}`);
  }
  const reply = (
    await terminal.question(
      `  Approve? y = yes, ${link === undefined ? "a = allow for this chat, " : ""}n = no, or say what to change › `,
      { signal },
    )
  ).trim();
  const choice = reply.toLowerCase();
  if (choice === "y" || choice === "yes") return "approve";
  if (choice === "a" && link === undefined) return "allow_for_chat";
  if (["", "n", "no"].includes(choice)) return "decline";
  return { changeRequest: reply };
}

const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
const inputClosed = new AbortController();
terminal.on("close", () => inputClosed.abort()); // Ctrl+D
terminal.on("SIGINT", () => terminal.close()); // Ctrl+C

console.log(`home-ai · ${config.model.name} · tools: ${tools.registry.listToolNames().join(", ")}`);
console.log(`run ${session.runId} · log: ${path.relative(process.cwd(), session.logger.file)}`);
console.log(`Type a question. /think <question> thinks harder, /reset clears the conversation, /exit quits.\n`);

try {
  while (true) {
    let input: string;
    try {
      const signal = AbortSignal.any([session.signal, inputClosed.signal]);
      input = (await terminal.question("you › ", { signal })).trim();
    } catch {
      break; // input closed or run cap reached
    }
    if (!input) continue;
    if (input === "/exit") break;
    if (input === "/reset") {
      session.reset();
      console.log("(conversation cleared)\n");
      continue;
    }

    const thinkHarder = /^\/think\s/.test(input);
    const question = thinkHarder ? input.slice("/think".length).trim() : input;
    try {
      const answer = await session.ask(
        question,
        {
          onToolCall: (name, args) => console.log(`  ↳ ${name} ${JSON.stringify(args)}`),
          onApprovalNeeded: (request, signal) => askForApproval(request, signal),
        },
        tools.registry,
        { thinkHarder },
      );
      console.log(`\nai › ${answer}\n`);
    } catch (error) {
      console.log(`\n[error] ${describeError(error)}\n`);
      if (session.ended) break;
    }
  }
} finally {
  if (session.signal.aborted) console.log(`[stopped] ${describeError(session.signal.reason)}`);
  session.close();
  terminal.close();
  await tools.close();
}
