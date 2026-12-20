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

  // The web UI. By default only this machine can reach it. Set HOME_AI_HOST=0.0.0.0 to open
  // it to your network; then HOME_AI_PASSWORD is required. If it's set, login is on either way.
  webPort: num("HOME_AI_PORT", 4321),
  webHost: process.env.HOME_AI_HOST ?? "127.0.0.1",
  webAllowedHosts: (process.env.HOME_AI_ALLOWED_HOSTS ?? "").split(",").filter((h) => h.trim()),
  webPassword: process.env.HOME_AI_PASSWORD || undefined,
};

export type Config = typeof config;
