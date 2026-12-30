import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import type { AppUsage, ServerStatus } from "../../../src/http/protocol.ts";
import { describeBackups, formatDisk, formatMemory, formatUptime } from "../../../src/server-status/format.ts";

/**
 * check_server: how the computer running all this is doing. It takes no input on purpose: the
 * commands it runs are fixed, so the model can't use it to run anything else. Admins only, since
 * it names the apps that are open.
 *
 * It runs inside home-ai and not in the tool server, since only home knows which apps there are.
 */
export function createCheckServerTool(readServerStatus: () => Promise<ServerStatus>): ToolDefinition {
  return defineTool({
    name: "check_server",
    description:
      "Check how the server (the computer you run on) is doing right now: CPU, memory, disk space, battery, uptime, " +
      "whether Ollama and apps like Kitchen are running, the last backup, and which apps use the most. Use it for questions like " +
      "'how is the server doing?', 'why is it slow?' or 'is it plugged in?'. It only looks and can't fix or close anything. " +
      "It knows nothing about the past. Answer in a few plain sentences, and start with the problems if there are any. " +
      "If there are none, say it's doing fine; don't invent concerns.",
    access: "admin",
    haiku: "never",
    changesThings: false,
    jobLabel: "server check",
    failure: "Couldn't check the server",
    input: {},
    async run() {
      return JSON.stringify(describeStatus(await readServerStatus()), null, 1);
    },
  });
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
    problems: status.problems.length > 0 ? status.problems.map((problem) => problem.message) : "none",
    cpu: `${cpu.busyPercent}% busy right now (part of that is you answering); its load over the last 15 minutes is ${cpu.load15MinPercent}%, and over 100% is only a problem if it's in the problems above`,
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
    homeAiUpFor: formatUptime(status.homeUptimeSec),
    macUpFor: formatUptime(status.macUptimeSec),
    services: status.services.map((service) => {
      const memoryNote = service.memoryBytes ? `, using ${formatMemory(service.memoryBytes)} of memory` : "";
      return `${service.name}: ${service.running ? `running${memoryNote}` : "not answering"}`;
    }),
    backups: status.backups.length > 0 ? describeBackups(status.backups) : "off",
    aiModelsInMemory: status.loadedModels,
    appsUsingTheMostMemory: status.topByMemory.map(describeApp),
    appsUsingTheMostCpu: status.topByCpu.map(describeApp),
  };
}
