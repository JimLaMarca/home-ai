import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AppUsage, ServerStatus } from "../../../src/http/protocol.ts";
import { formatDisk, formatMemory, formatUptime } from "../../../src/server-status/format.ts";
import { readServerStatus } from "../../../src/server-status/read-status.ts";

/**
 * check_server: how the computer running all this is doing. It takes no input on purpose: the
 * commands it runs are fixed, so the model can't use it to run anything else. Admins only, since
 * it names the apps that are open.
 */
export function registerCheckServer(server: McpServer): void {
  server.registerTool(
    "check_server",
    {
      description:
        "Check how the server (the computer you run on) is doing right now: CPU, memory, disk space, battery, uptime, " +
        "whether Ollama, Kitchen and Family Hub are running, and which apps use the most. Use it for questions like " +
        "'how is the server doing?', 'why is it slow?' or 'is it plugged in?'. It only looks and can't fix or close anything. " +
        "It knows nothing about the past. Answer in a few plain sentences, and start with the problems if there are any. " +
        "If there are none, say it's doing fine; don't invent concerns.",
      annotations: { readOnlyHint: true },
      _meta: { "home-ai/admin-only": true },
      inputSchema: {},
    },
    async () => {
      const status = await readServerStatus({
        ollamaUrl: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
        kitchenUrl: process.env.HOME_AI_MEALIE_URL ?? "http://127.0.0.1:9000",
        familyHubUrl: process.env.HOME_AI_FAMILY_HUB_URL ?? "http://127.0.0.1:8137",
      });
      return { content: [{ type: "text", text: JSON.stringify(describeStatus(status), null, 1) }] };
    },
  );
}

/**
 * How much of its memory a Mac lets the graphics chip use, which is where AI models run. It's
 * about two thirds on Macs up to 36 GB, and more on bigger ones, so this is on the careful side.
 */
const MODEL_SHARE_OF_MEMORY = 2 / 3;

/**
 * Turns the readings into words and rounded numbers. Models are bad at turning bytes into
 * gigabytes, and at judging whether a number is a problem.
 */
export function describeStatus(status: ServerStatus): Record<string, unknown> {
  const { cpu, memory, disk, battery } = status;
  const describeApp = (app: AppUsage) =>
    `${app.name}: ${formatMemory(app.memoryBytes)} of memory, ${app.cpuPercent}% of the CPU`;
  return {
    problems: status.problems.length > 0 ? status.problems : "none",
    cpu: `${cpu.busyPercent}% busy right now (part of that is you answering); ${cpu.load15MinPercent}% of what it can handle over the last 15 minutes`,
    memory: memory
      ? `${formatMemory(memory.usedBytes)} of ${formatMemory(memory.totalBytes)} used, memory pressure is ${memory.pressure}`
      : "couldn't be read",
    disk: disk ? `${formatDisk(disk.freeBytes)} free of ${formatDisk(disk.totalBytes)}` : "couldn't be read",
    ...(memory
      ? {
          biggestAiModelItCanRun: `about ${formatMemory(memory.totalBytes * MODEL_SHARE_OF_MEMORY)}. A bigger one won't run well however much disk is free, since models run in memory`,
        }
      : {}),
    battery: battery
      ? `${battery.percent}%, ${battery.pluggedIn ? "plugged in" : "not plugged in"}`
      : "no battery found",
    upFor: formatUptime(status.uptimeSec),
    services: status.services.map((service) => {
      const memoryNote = service.memoryBytes ? `, using ${formatMemory(service.memoryBytes)} of memory` : "";
      return `${service.name}: ${service.running ? `running${memoryNote}` : "not answering"}`;
    }),
    aiModelsInMemory: status.loadedModels,
    appsUsingTheMostMemory: status.topByMemory.map(describeApp),
    appsUsingTheMostCpu: status.topByCpu.map(describeApp),
  };
}
