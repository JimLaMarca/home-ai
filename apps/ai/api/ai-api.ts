import { Hono } from "hono";
import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import type { HomeEnvironment } from "../../../src/http/api.ts";
import type { Config } from "../config.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { createChatRoutes } from "./chat-routes.ts";
import { Chats } from "./chats.ts";
import { createJobRoutes } from "./job-routes.ts";
import { createLogRoutes } from "./log-routes.ts";
import type { JobEditor } from "../jobs/job-editor.ts";

export type AiApiOptions = {
  /**
   * the tools every chat shares
   */
  tools: ToolRegistry;
  calendars: PersonalCalendars;
  config: Config;
  jobEditor: JobEditor;
};

/**
 * Everything the AI answers under /ai/api. Home has already checked who's asking, and that they may open the AI.
 *
 * @returns the routes, closeAll to end every chat, and hasOpenChats
 */
export function createAiApi({ tools, calendars, config, jobEditor }: AiApiOptions) {
  const chats = new Chats({ tools, calendars, config });
  const routes = new Hono<HomeEnvironment>()
    .route("/", createChatRoutes(chats, config))
    .route("/", createLogRoutes(chats, config))
    .route("/jobs", createJobRoutes(jobEditor));
  return { routes, closeAll: () => chats.closeAll(), hasOpenChats: () => chats.hasOpen() };
}

export type AiRoutes = ReturnType<typeof createAiApi>["routes"];
