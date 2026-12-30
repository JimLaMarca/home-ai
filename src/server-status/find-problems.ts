import type { ServerProblem, ServerStatus } from "../http/protocol.ts";

const LOW_BATTERY_PERCENT = 20;
const LOW_DISK_BYTES = 25e9; // about one more model the size of Gemma
const BUSY_LOAD_PERCENT = 100;
const BUSY_CPU_PERCENT = 80;

/**
 * Picks out what needs attention, in plain words. The home page and the AI both show these, so
 * they always agree on what counts as a problem.
 */
export function findProblems(status: Omit<ServerStatus, "problems">): ServerProblem[] {
  const { cpu, memory, disk, battery, services, backups } = status;
  const problems: ServerProblem[] = [];
  const add = (about: ServerProblem["about"], message: string) => problems.push({ about, message });
  for (const service of services) {
    if (!service.running) add("services", `${service.name} isn't running, or isn't answering.`);
  }
  if (memory?.pressure === "critical")
    add("memory", "Memory is nearly full, so everything will be slow. Closing apps will help.");
  if (memory?.pressure === "high") add("memory", "Memory is getting tight. Closing apps will help.");
  // Lots of tiny tasks can wait in line while the CPU has little to do, so the load alone doesn't say much.
  if (cpu.load15MinPercent > BUSY_LOAD_PERCENT && cpu.busyPercent >= BUSY_CPU_PERCENT)
    add("cpu", "The CPU has had more work than it can keep up with for the last 15 minutes.");
  if (disk && disk.freeBytes < LOW_DISK_BYTES)
    add("disk", `The disk is almost full: ${Math.round(disk.freeBytes / 1e9)} GB left.`);
  if (battery && !battery.pluggedIn) {
    const isLow = battery.percent <= LOW_BATTERY_PERCENT;
    add(
      "battery",
      `It's running on battery, at ${battery.percent}%.${isLow ? " Plug it in soon, or the server will go off." : ""}`,
    );
  }
  for (const { name, problem } of backups) {
    if (problem) add("backups", `The backup to ${name} isn't working. ${problem}`);
  }
  return problems;
}
