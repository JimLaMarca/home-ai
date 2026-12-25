import path from "node:path";
import { Hono } from "hono";
import type { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";
import { projectRoot } from "../../src/config.ts";
import type { HomeEnvironment } from "../../src/http/api.ts";
import type { MountedAppEntry } from "../../src/http/app-entry.ts";
import type { ServerStatus } from "../../src/http/protocol.ts";
import { readWebFile } from "../../src/http/web-files.ts";
import { type AiRoutes, createAiApi } from "./api/ai-api.ts";
import { config } from "./config.ts";
import { startLogCleanup } from "./harness/log-cleanup.ts";
import { startToolServer, type ToolServer } from "./harness/tool-server.ts";
import { startJobs } from "./jobs/index.ts";
import { JobEditor } from "./jobs/job-editor.ts";
import type { Scheduler } from "./jobs/scheduler.ts";
import { createPeopleLister } from "./jobs/people.ts";
import { createHomeTools } from "./tools/home-tools.ts";
import type { UserStore } from "../../src/auth/users.ts";

export type { AiRoutes };

const WEB_FOLDER = path.join(projectRoot, "dist", "ai");

export type AiAppOptions = {
  calendars: PersonalCalendars;
  users: UserStore;
  /**
   * checks how this computer is doing, for the check_server tool
   */
  readServerStatus: () => Promise<ServerStatus>;
};

/**
 * The AI app: the chat agent, its API, and its web page. This is the only file home imports.
 */
export function createAiApp({ calendars, users, readServerStatus }: AiAppOptions): MountedAppEntry {
  let toolServer: ToolServer | null = null;
  let jobs: Scheduler | null = null;
  let api: ReturnType<typeof createAiApi> | null = null;

  return {
    id: "ai",
    name: "AI",
    description: "Chat with the assistant that runs on this computer.",
    href: "/ai/",
    kind: "mounted",
    app: {
      async start() {
        toolServer = await startToolServer(config);
        const listPeople = createPeopleLister(users, config.textPeople);
        const jobEditor = new JobEditor({ folder: config.jobsFolder, listPeople });
        const tools = toolServer.registry.with(createHomeTools({ readServerStatus, jobEditor }));
        api = createAiApi({ tools, calendars, config, jobEditor });
        startLogCleanup(config.logDir, config.logKeepDays);
        jobs = startJobs({ tools, calendars, config, listPeople });
        return new Hono<HomeEnvironment>().route("/api", api.routes).get("*", (context) => {
          const pathInApp = context.req.path.slice("/ai".length);
          if (pathInApp.startsWith("/api/")) return context.notFound();
          return readWebFile(WEB_FOLDER, pathInApp);
        });
      },

      describe: () =>
        `model ${config.model.name} · tools: ${toolServer?.registry.listToolNames().join(", ") ?? "none"}`,

      isBusy: () => Boolean(api?.hasOpenChats() || jobs?.isBusy),

      async stop() {
        jobs?.stop();
        api?.closeAll();
        await toolServer?.close();
      },
    },
  };
}
