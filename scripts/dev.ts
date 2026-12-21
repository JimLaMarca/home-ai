// `npm run dev`: runs the API server (:4321) and the Vite dev server (:5173) together.
// Open http://localhost:5173: edits to the React app show up instantly, and /api calls are
// forwarded to the API server. Ctrl+C stops both.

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

start("api", ["src/server.ts"]);
start("vite", ["node_modules/vite/bin/vite.js", "--config", "apps/ai/web/vite.config.ts"]);
