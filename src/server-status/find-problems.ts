import type { ServerStatus } from "../http/protocol.ts";

const LOW_BATTERY_PERCENT = 20;
const LOW_DISK_BYTES = 25e9; // about one more model the size of Gemma
const BUSY_LOAD_PERCENT = 100;

/**
 * Picks out what needs attention, in plain words. The home page and the AI both show these, so
 * they always agree on what counts as a problem.
 */
export function findProblems(status: Omit<ServerStatus, "problems">): string[] {
  const { cpu, memory, disk, battery, services } = status;
  const problems: string[] = [];
  for (const service of services) {
    if (!service.running) problems.push(`${service.name} isn't running, or isn't answering.`);
  }
  if (memory?.pressure === "critical")
    problems.push("Memory is nearly full, so everything will be slow. Closing apps will help.");
  if (memory?.pressure === "high") problems.push("Memory is getting tight. Closing apps will help.");
  if (cpu.load15MinPercent > BUSY_LOAD_PERCENT)
    problems.push("The CPU has had more work than it can keep up with for the last 15 minutes.");
  if (disk && disk.freeBytes < LOW_DISK_BYTES)
    problems.push(`The disk is almost full: ${Math.round(disk.freeBytes / 1e9)} GB left.`);
  if (battery && !battery.pluggedIn) {
    const isLow = battery.percent <= LOW_BATTERY_PERCENT;
    problems.push(
      `It's running on battery, at ${battery.percent}%.${isLow ? " Plug it in soon, or the server will go off." : ""}`,
    );
  }
  return problems;
}
