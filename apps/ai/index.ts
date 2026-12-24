import path from "node:path";
import { projectRoot } from "../../src/config.ts";
import { sendError } from "../../src/http/json.ts";
import type { MountedApp } from "../../src/http/mounted-app.ts";
import { serveWebApp } from "../../src/http/static-files.ts";
import { createAiApi } from "./api/routes.ts";
import { config } from "./config.ts";
import { startLogCleanup } from "./harness/log-cleanup.ts";
import { startJobs } from "./jobs/index.ts";
import type { Scheduler } from "./jobs/scheduler.ts";
import { startToolServer, type ToolServer } from "./harness/tool-server.ts";

const WEB_FOLDER = path.join(projectRoot, "dist", "ai");

/**
 * The AI app: the chat agent, its API, and its web page. This is the only file home imports.
 */
export function createAiApp(): MountedApp {
  let tools: ToolServer | null = null;
  let jobs: Scheduler | null = null;
  let api: ReturnType<typeof createAiApi> | null = null;

  return {
    async start() {
      tools = await startToolServer(config);
      api = createAiApi(tools);
      startLogCleanup(config.logDir, config.logKeepDays);
      jobs = startJobs(tools.registry, config);
    },

    async handleRequest(appRequest) {
      const { request, response, path: appPath } = appRequest;
      if (appPath.startsWith("/api/")) {
        if (!api) return sendError(response, 503, "The AI app isn't running.");
        return api.handleApiRequest(appRequest);
      }
      if (request.method === "GET") return serveWebApp(WEB_FOLDER, appPath, response);
      sendError(response, 405, "Method not allowed");
    },

    describe: () => `model ${config.model.name} · tools: ${tools?.registry.listToolNames().join(", ") ?? "none"}`,

    async stop() {
      jobs?.stop();
      api?.closeAll();
      await tools?.close();
    },
  };
}
