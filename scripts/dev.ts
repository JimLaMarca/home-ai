// `npm run dev`: runs the home server (:4321) and a Vite dev server for each web page (home on
// :5173, the AI on :5174) together. Open http://localhost:5173: edits to the pages show up
// instantly, and API calls are forwarded to the home server. Ctrl+C stops everything.

import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const children: ChildProcess[] = [];

function start(name: string, args: string[]): void {
  const child = spawn(process.execPath, args, { cwd: root, stdio: "inherit" });
  child.on("exit", (code) => {
    console.log(`[dev] ${name} exited (${code ?? "signal"}); stopping`);
    stopAll(code ?? 0);
  });
  children.push(child);
}

let stopping = false;
function stopAll(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500);
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
process.on("SIGHUP", () => stopAll(0)); // the terminal window was closed

start("server", ["src/server.ts"]);
start("home page", ["node_modules/vite/bin/vite.js", "--config", "web/vite.config.ts"]);
start("AI page", ["node_modules/vite/bin/vite.js", "--config", "apps/ai/web/vite.config.ts"]);
