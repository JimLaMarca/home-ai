// The terminal chat: start the tool server, open a session, then read a line, ask, print.
// One process = one session = one run (one run ID, one log file).

import path from "node:path";
import readline from "node:readline/promises";
import { config as homeConfig } from "../../src/config.ts";
import { readServerStatus } from "../../src/server-status/read-status.ts";
import { config } from "./config.ts";
import { startLogCleanup } from "./harness/log-cleanup.ts";
import type { ApprovalRequest } from "./harness/approval-gate.ts";
import { toLocalTool } from "./harness/define-tool.ts";
import { describeError } from "./harness/logger.ts";
import { ChatSession, type ApprovalReply } from "./harness/session.ts";
import { startToolServer, type ToolServer } from "./harness/tool-server.ts";
import { describeCalendarDate } from "./shared/calendar-date.ts";
import { CalendarReader } from "./shared/calendar-reader.ts";
import { createCalendarTools } from "./tools/calendar.ts";
import { openAccountDatabase } from "../../src/auth/account-database.ts";
import { UserStore } from "../../src/auth/users.ts";
import { JobEditor } from "./jobs/job-editor.ts";
import { createPeopleLister } from "./jobs/people.ts";
import { createHomeTools } from "./tools/home-tools.ts";

let toolServer: ToolServer;
try {
  toolServer = await startToolServer(config);
} catch (error) {
  console.error(`[fatal] could not start the tool server: ${describeError(error)}`);
  process.exit(1);
}
startLogCleanup(config.logDir, config.logKeepDays);
// Nobody signs in here, so it only has the family's calendar.
const calendarTools = createCalendarTools(new CalendarReader(config.familyHubUrl)).map(toLocalTool);
const users = new UserStore(await openAccountDatabase(homeConfig.dataDir));
const homeTools = createHomeTools({
  readServerStatus: () => readServerStatus(homeConfig.ollamaUrl, []),
  jobEditor: new JobEditor({ folder: config.jobsFolder, listPeople: createPeopleLister(users, config.textPeople) }),
});
const tools = toolServer.registry.with([...calendarTools, ...homeTools]);
const session = new ChatSession(tools, config);

/**
 * Asks in the terminal whether a tool that changes something may run, or a link may be opened.
 *
 * @param signal gives up (counts as no) when the wait times out or the run ends
 * @returns the user's decision
 */
async function askForApproval(
  { title, args, preview, link, askEveryTime }: ApprovalRequest,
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
  const mayAllowForChat = link === undefined && !askEveryTime;
  const reply = (
    await terminal.question(
      `  Approve? y = yes, ${mayAllowForChat ? "a = allow for this chat, " : ""}n = no, or say what to change › `,
      { signal },
    )
  ).trim();
  const choice = reply.toLowerCase();
  if (choice === "y" || choice === "yes") return "approve";
  if (choice === "a" && mayAllowForChat) return "allow_for_chat";
  if (["", "n", "no"].includes(choice)) return "decline";
  return { changeRequest: reply };
}

const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
const inputClosed = new AbortController();
terminal.on("close", () => inputClosed.abort()); // Ctrl+D
terminal.on("SIGINT", () => terminal.close()); // Ctrl+C

console.log(`home-ai · ${config.model.name} · tools: ${tools.listToolNames().join(", ")}`);
console.log(`run ${session.runId} · log: ${path.relative(process.cwd(), session.logger.file)}`);
console.log(`Type a question. /think <question> thinks harder, /reset clears the conversation, /exit quits.\n`);

try {
  while (true) {
    let input: string;
    try {
      const signal = AbortSignal.any([session.signal, inputClosed.signal]);
      input = (await terminal.question("you › ", { signal })).trim();
    } catch {
      break; // input closed, or the chat ended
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
        tools,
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
  await toolServer.close();
}
