import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { ModelSettings } from "../apps/ai/harness/model-client.ts";
import type { BenchConfig } from "./configs.ts";

const OLLAMA_PORT = 11_435; // your own Ollama is on 11434 and isn't touched
const OMLX_PORT = 8_123;
const START_TIMEOUT_MS = 60_000;

export type Runner = { url: string; api: ModelSettings["api"]; pid: number; stop(): Promise<void> };

/**
 * Starts a private copy of the program that runs the model, with the setup's settings.
 *
 * @param logFile where the program's own output goes
 * @param omlxFolder where oMLX's models and cache are
 */
export async function startRunner(config: BenchConfig, logFile: string, omlxFolder: string): Promise<Runner> {
  const isOllama = config.runner === "ollama";
  const url = `http://127.0.0.1:${isOllama ? OLLAMA_PORT : OMLX_PORT}`;
  if (await isAnswering(url)) throw new Error(`Something is already running at ${url}.`);

  const [command, args, env] = isOllama
    ? ["ollama", ["serve"], { OLLAMA_HOST: `127.0.0.1:${OLLAMA_PORT}`, OLLAMA_NOPRUNE: "1", OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_NUM_PARALLEL: "1" }]
    : [
        "omlx",
        ["serve", "--host", "127.0.0.1", "--port", String(OMLX_PORT), "--model-dir", path.join(omlxFolder, "models"), "--base-path", path.join(omlxFolder, "home")],
        {},
      ];
  const child = spawn(command, [...args, ...(config.args ?? [])], { env: { ...process.env, ...env, ...config.env }, stdio: ["ignore", "pipe", "pipe"] });
  const log = createWriteStream(logFile);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });

  const giveUpAt = Date.now() + START_TIMEOUT_MS;
  while (!(await isAnswering(url))) {
    if (child.exitCode !== null || Date.now() > giveUpAt) {
      child.kill();
      throw new Error(`${command} didn't start. Its log: ${logFile}`);
    }
    await sleep(300);
  }
  return { url, api: isOllama ? "ollama" : "openai", pid: child.pid!, stop: () => stopProcess(child) };
}

async function isAnswering(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

async function stopProcess(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await Promise.race([exited, sleep(15_000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}
