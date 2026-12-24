// The AI app's settings. Environment variables override the defaults. Home-level settings (port,
// HTTPS, accounts) are in src/config.ts.

import os from "node:os";
import path from "node:path";
import { config as homeConfig, projectRoot, readPositiveNumber, roundLocation } from "../../src/config.ts";
import type { ModelSettings } from "./harness/model-client.ts";
import { readPeople } from "./jobs/people.ts";

/**
 * Reads a setting that has to be one of a few words.
 *
 * @throws if it's set to something else
 */
function readChoice<Choice extends string>(name: string, choices: readonly Choice[], fallback: Choice): Choice {
  const value = process.env[name] || fallback;
  const choice = choices.find((option) => option === value);
  if (!choice) throw new Error(`${name} must be one of: ${choices.join(", ")}`);
  return choice;
}

/**
 * The model, and the program that runs it. Switching to another program is only a matter of
 * settings; the README has examples.
 */
function readModelSettings(): ModelSettings {
  const think = readChoice("HOME_AI_MODEL_THINK", ["default", "on", "off"], "off");
  return {
    api: readChoice("HOME_AI_MODEL_API", ["ollama", "openai"], "ollama"),
    url: (process.env.HOME_AI_MODEL_URL || homeConfig.ollamaUrl).replace(/\/+$/, ""),
    name: process.env.HOME_AI_MODEL ?? "gemma4:26b-a4b-it-qat",
    contextTokens: readPositiveNumber("HOME_AI_NUM_CTX", 32_768),
    ...(think === "default" ? {} : { think: think === "on" }),
  };
}

/**
 * Reads where home is, for the weather. A mistake in it only turns the weather off, not the whole AI.
 */
function readWeatherLocation(): string {
  try {
    return roundLocation(homeConfig.weatherLocation);
  } catch (error) {
    console.error(`[weather] ${(error as Error).message}`);
    return "";
  }
}

const settings = {
  ollamaHost: homeConfig.ollamaUrl, // for the server check; the model itself is below
  model: readModelSettings(),
  docsRoot: path.resolve(process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs")),
  logDir: process.env.HOME_AI_LOG_DIR ?? path.join(projectRoot, "logs"),
  logKeepDays: readPositiveNumber("HOME_AI_LOG_KEEP_DAYS", 30), // older logs, and the changes in them, get deleted
  rulesFile: process.env.HOME_AI_RULES ?? path.join(import.meta.dirname, "rules.md"), // your own instructions for the model

  // Google Sheets (read_sheet) and Apple Reminders (the grocery tools)
  sheets: process.env.HOME_AI_SHEETS ?? "", // "name (what it holds)=<sheet link or id>; ..."; only these can be read
  googleCredentials:
    process.env.HOME_AI_GOOGLE_CREDENTIALS ?? path.join(projectRoot, "data", "google-service-account.json"),
  groceryList: process.env.HOME_AI_GROCERY_LIST ?? "Groceries", // the Reminders list the grocery tools use
  remindersLists: process.env.HOME_AI_REMINDERS_LISTS ?? process.env.HOME_AI_GROCERY_LIST ?? "Groceries", // the only lists home-ai may touch

  // Kitchen (the recipe and meal plan tools)
  mealieUrl: homeConfig.mealieUrl,
  kitchenToken: process.env.HOME_AI_KITCHEN_TOKEN ?? "", // made by `npm run kitchen:connect-ai`

  familyHubUrl: homeConfig.familyHubUrl, // the to-do tools
  weatherLocation: readWeatherLocation(), // rounded, like "40.71,-74.01"

  // Jobs: texts on a schedule, like the weekly briefing
  jobsFolder: homeConfig.dataDir,
  textPeople: process.env.HOME_AI_TEXT_PEOPLE ?? "", // "Jim=207-555-0123, Dani=..."; only these people can get a text

  maxTurns: readPositiveNumber("HOME_AI_MAX_TURNS", 15), // model calls per question
  modelTimeoutMs: readPositiveNumber("HOME_AI_MODEL_TIMEOUT_MS", 180_000), // first call also loads the model
  maxResultCharacters: readPositiveNumber("HOME_AI_MAX_RESULT_CHARS", 24_000), // the most one web page or sheet hands the model
  toolTimeoutMs: readPositiveNumber("HOME_AI_TOOL_TIMEOUT_MS", 15_000),
  runCapMs: readPositiveNumber("HOME_AI_RUN_CAP_MS", 30 * 60_000), // whole chat session
};

/**
 * The settings the tools need, and nothing else. They go to the tool server in one piece.
 */
export type ToolSettings = Pick<
  typeof settings,
  | "docsRoot"
  | "sheets"
  | "googleCredentials"
  | "groceryList"
  | "remindersLists"
  | "maxResultCharacters"
  | "ollamaHost"
  | "mealieUrl"
  | "kitchenToken"
  | "familyHubUrl"
  | "weatherLocation"
  | "jobsFolder"
> & {
  /**
   * Who can get texts. Only the names, never the numbers.
   */
  textNames: string[];
};

function pickToolSettings(): ToolSettings {
  const { docsRoot, sheets, googleCredentials, groceryList, remindersLists, maxResultCharacters } = settings;
  const { ollamaHost, mealieUrl, kitchenToken, familyHubUrl, weatherLocation, jobsFolder } = settings;
  return {
    ...{ docsRoot, sheets, googleCredentials, groceryList, remindersLists, maxResultCharacters },
    ...{ ollamaHost, mealieUrl, kitchenToken, familyHubUrl, weatherLocation, jobsFolder },
    textNames: readPeople(settings.textPeople).map((person) => person.name),
  };
}

export const config = { ...settings, tools: pickToolSettings() };

export type Config = typeof config;
