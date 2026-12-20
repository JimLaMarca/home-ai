// Every knob in one place. Environment variables override the defaults.

import os from "node:os";
import path from "node:path";

const num = (name: string, fallback: number) => {
  const raw = process.env[name];
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
};

const projectRoot = path.resolve(import.meta.dirname, "../..");

export const config = {
  ollamaHost: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
  model: process.env.HOME_AI_MODEL ?? "gpt-oss:20b",
  docsRoot: process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"),
  logDir: path.join(projectRoot, "logs"),
  dataDir: process.env.HOME_AI_DATA ?? path.join(projectRoot, "data"), // users and sessions
  certDir: path.join(projectRoot, "certs"), // made by `npm run cert`

  maxTurns: num("HOME_AI_MAX_TURNS", 15), // model calls per question
  modelTimeoutMs: num("HOME_AI_MODEL_TIMEOUT_MS", 180_000), // first call also loads the model
  toolTimeoutMs: num("HOME_AI_TOOL_TIMEOUT_MS", 15_000),
  runCapMs: num("HOME_AI_RUN_CAP_MS", 30 * 60_000), // whole chat session

  // The web UI. By default only this machine can reach it. HOME_AI_HOST=0.0.0.0 opens it to
  // your network, which requires HTTPS and at least one user account (see src/api/server.ts).
  webPort: num("HOME_AI_PORT", 4321),
  webHost: process.env.HOME_AI_HOST ?? "127.0.0.1",
  webAllowedHosts: (process.env.HOME_AI_ALLOWED_HOSTS ?? "").split(",").filter((h) => h.trim()),

  // HTTPS. By default the server uses certs/server.crt and certs/server.key if they exist
  // (`npm run cert` makes them). Point these at other files, e.g. a real certificate for your
  // domain later. HOME_AI_TLS=off forces plain HTTP (only allowed for local-only use).
  tlsEnabled: process.env.HOME_AI_TLS !== "off",
  tlsCertFile: process.env.HOME_AI_TLS_CERT ?? path.join(projectRoot, "certs", "server.crt"),
  tlsKeyFile: process.env.HOME_AI_TLS_KEY ?? path.join(projectRoot, "certs", "server.key"),
};

export type Config = typeof config;
