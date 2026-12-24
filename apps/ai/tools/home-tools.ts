import type { ServerStatus } from "../../../src/http/protocol.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import type { Tool } from "../harness/registry.ts";
import type { JobEditor } from "../jobs/job-editor.ts";
import { createCheckServerTool } from "./check-server.ts";
import { createJobTools } from "./jobs.ts";

export type HomeToolsOptions = { readServerStatus: () => Promise<ServerStatus>; jobEditor: JobEditor };

/**
 * The tools that run inside home-ai instead of the tool server, because they need what only home knows: which apps
 * there are, and who can get texts.
 */
export function createHomeTools({ readServerStatus, jobEditor }: HomeToolsOptions): Tool[] {
  return [createCheckServerTool(readServerStatus), ...createJobTools(jobEditor)].map(toLocalTool);
}
