// Every knob in one place. Environment variables override the defaults.

import os from "node:os";
import path from "node:path";

const num = (name: string, fallback: number) => {
  const raw = process.env[name];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
};

export const config = {
  ollamaHost: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
  model: process.env.HOME_AI_MODEL ?? "gpt-oss:20b",
  docsRoot: process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"),
  logDir: path.resolve(import.meta.dirname, "../../logs"),

  maxTurns: num("HOME_AI_MAX_TURNS", 15), // model calls per question
  modelTimeoutMs: num("HOME_AI_MODEL_TIMEOUT_MS", 180_000), // first call also loads the model
  toolTimeoutMs: num("HOME_AI_TOOL_TIMEOUT_MS", 15_000),
  runCapMs: num("HOME_AI_RUN_CAP_MS", 30 * 60_000), // whole chat session

  webPort: num("HOME_AI_PORT", 4321), // the web UI, on 127.0.0.1 only
};

export type Config = typeof config;
