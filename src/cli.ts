// Terminal chat: start the tool server, open a session, then read a line, ask, print.
// One process = one session = one run (one run ID, one log file, one time cap).
// The web UI (src/web/server.ts) uses the same session and tool-server modules.

import path from "node:path";
import readline from "node:readline/promises";
import { config } from "./harness/config.ts";
import { describeError } from "./harness/logger.ts";
import { ChatSession } from "./harness/session.ts";
import { startToolServer } from "./harness/tool-server.ts";

let tools;
try {
  tools = await startToolServer(config);
} catch (err) {
  console.error(`[fatal] could not start the tool server: ${describeError(err)}`);
  process.exit(1);
}
const session = new ChatSession(tools.registry, config);

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const inputClosed = new AbortController();
rl.on("close", () => inputClosed.abort()); // Ctrl+D
rl.on("SIGINT", () => rl.close()); // Ctrl+C

console.log(`home-ai · ${config.model} · tools: ${tools.registry.names().join(", ")}`);
console.log(`run ${session.runId} · log: ${path.relative(process.cwd(), session.logger.file)}`);
console.log(`Type a question. /reset clears the conversation, /exit quits.\n`);

try {
  while (true) {
    let input: string;
    try {
      const signal = AbortSignal.any([session.signal, inputClosed.signal]);
      input = (await rl.question("you › ", { signal })).trim();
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

    try {
      const answer = await session.ask(input, {
        onToolCall: (name, args) => console.log(`  ↳ ${name} ${JSON.stringify(args)}`),
      });
      console.log(`\nai › ${answer}\n`);
    } catch (err) {
      console.log(`\n[error] ${describeError(err)}\n`);
      if (session.ended) break;
    }
  }
} finally {
  if (session.signal.aborted) console.log(`[stopped] ${describeError(session.signal.reason)}`);
  session.close();
  rl.close();
  await tools.close();
}
