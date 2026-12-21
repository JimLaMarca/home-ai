// The AI app's settings. Environment variables override the defaults. Home-level settings (port,
// HTTPS, accounts) are in src/config.ts.

import os from "node:os";
import path from "node:path";
import { projectRoot, readPositiveNumber } from "../../src/config.ts";

export const config = {
  ollamaHost: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
  model: process.env.HOME_AI_MODEL ?? "gemma4:26b-a4b-it-qat",
  docsRoot: process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"),
  logDir: process.env.HOME_AI_LOG_DIR ?? path.join(projectRoot, "logs"),
  logKeepDays: readPositiveNumber("HOME_AI_LOG_KEEP_DAYS", 30), // older logs, and the changes in them, get deleted
  rulesFile: process.env.HOME_AI_RULES ?? path.join(import.meta.dirname, "rules.md"), // your own instructions for the model

  // Google Sheets (read_sheet) and Apple Reminders (the grocery tools)
  sheets: process.env.HOME_AI_SHEETS ?? "", // "name (what it holds)=<sheet link or id>; ..."; only these can be read
  googleCredentials: process.env.HOME_AI_GOOGLE_CREDENTIALS ?? path.join(projectRoot, "data", "google-service-account.json"),
  groceryList: process.env.HOME_AI_GROCERY_LIST ?? "Groceries", // the Reminders list the grocery tools use
  remindersLists: process.env.HOME_AI_REMINDERS_LISTS ?? process.env.HOME_AI_GROCERY_LIST ?? "Groceries", // the only lists home-ai may touch

  // Kitchen (the recipe and meal plan tools)
  mealieUrl: process.env.HOME_AI_MEALIE_URL ?? "http://127.0.0.1:9000",
  kitchenToken: process.env.HOME_AI_KITCHEN_TOKEN ?? "", // made by `npm run kitchen:connect-ai`

  maxTurns: readPositiveNumber("HOME_AI_MAX_TURNS", 15), // model calls per question
  modelTimeoutMs: readPositiveNumber("HOME_AI_MODEL_TIMEOUT_MS", 180_000), // first call also loads the model
  toolTimeoutMs: readPositiveNumber("HOME_AI_TOOL_TIMEOUT_MS", 15_000),
  runCapMs: readPositiveNumber("HOME_AI_RUN_CAP_MS", 30 * 60_000), // whole chat session
};

export type Config = typeof config;
