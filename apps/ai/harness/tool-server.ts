import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Config } from "../config.ts";
import { readPeople } from "../jobs/people.ts";
import { registerMcpTools, ToolRegistry } from "./registry.ts";

export type ToolServer = { registry: ToolRegistry; close(): Promise<void> };

/**
 * Starts the MCP tool server as a child process and fills a registry with its tools. The
 * terminal chat and the web UI both use this, and keep one tool server for as long as they run.
 *
 * @returns the registry, and close() to stop the tool server
 */
export async function startToolServer(config: Config): Promise<ToolServer> {
  const client = new Client({ name: "home-ai-harness", version: "0.1.0" });
  const transport = new StdioClientTransport({
    command: process.execPath, // this same node binary
    args: [path.resolve(import.meta.dirname, "../tools/tools-server.ts")],
    // The tool server only sees what's passed here, plus basics like PATH and HOME.
    env: {
      ...getDefaultEnvironment(),
      HOME_AI_DOCS: config.docsRoot,
      HOME_AI_SHEETS: config.sheets,
      HOME_AI_GOOGLE_CREDENTIALS: config.googleCredentials,
      HOME_AI_GROCERY_LIST: config.groceryList,
      HOME_AI_REMINDERS_LISTS: config.remindersLists,
      HOME_AI_MAX_RESULT_CHARS: String(config.maxResultCharacters),
      OLLAMA_HOST: config.ollamaHost,
      HOME_AI_MEALIE_URL: config.mealieUrl,
      HOME_AI_KITCHEN_TOKEN: config.kitchenToken,
      HOME_AI_FAMILY_HUB_URL: config.familyHubUrl,
      HOME_AI_WEATHER_LOCATION: config.weatherLocation,
      HOME_AI_JOBS_FOLDER: config.jobsFolder,
      HOME_AI_TEXT_NAMES: readPeople(config.textPeople)
        .map((person) => person.name)
        .join(","), // never the numbers
    },
    stderr: "ignore", // the server's stderr is just diagnostics
  });
  await client.connect(transport);

  const registry = new ToolRegistry();
  await registerMcpTools(registry, client, config.toolTimeoutMs);
  return { registry, close: () => client.close() };
}
