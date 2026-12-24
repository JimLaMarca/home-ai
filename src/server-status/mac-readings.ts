import { execFile } from "node:child_process";
import os from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import type { AppUsage, MemoryPressure, ServerStatus } from "../http/protocol.ts";

const COMMAND_TIMEOUT_MS = 5000;
const CPU_SAMPLE_MS = 1000;
const runFile = promisify(execFile);

/**
 * Runs one of the fixed commands below. Nothing from a person or the AI ever ends up in here.
 */
export async function runCommand(command: string, args: string[]): Promise<string> {
  const { stdout } = await runFile(command, args, { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

/**
 * Adds up how long every core has been working and idle since the computer started.
 */
function readCpuTimes(): { idle: number; total: number } {
  const times = { idle: 0, total: 0 };
  for (const core of os.cpus()) {
    times.idle += core.times.idle;
    times.total += Object.values(core.times).reduce((sum, time) => sum + time, 0);
  }
  return times;
}

/**
 * Watches the CPU for a second to see how busy it is.
 */
export async function readCpu(): Promise<ServerStatus["cpu"]> {
  const before = readCpuTimes();
  await wait(CPU_SAMPLE_MS);
  const after = readCpuTimes();
  const elapsed = after.total - before.total;
  const busyShare = elapsed > 0 ? 1 - (after.idle - before.idle) / elapsed : 0;
  const cores = os.cpus().length;
  return {
    busyPercent: Math.round(busyShare * 100),
    load15MinPercent: Math.round((os.loadavg()[2]! / cores) * 100),
    cores,
  };
}

const PRESSURE_LEVELS: Record<string, MemoryPressure> = { "1": "normal", "2": "high", "4": "critical" };

/**
 * Works out the same "Memory Used" that Activity Monitor shows: what apps hold, what the system
 * can't move, and what's been compressed. Files kept in memory to speed things up don't count,
 * since the Mac drops those whenever it needs the space.
 *
 * @param vmStat what `vm_stat` printed
 * @param pressureLevel what `sysctl -n kern.memorystatus_vm_pressure_level` printed
 * @param swapUsage what `sysctl -n vm.swapusage` printed
 */
export function parseMemory(
  vmStat: string,
  pressureLevel: string,
  swapUsage: string,
  totalBytes: number,
): NonNullable<ServerStatus["memory"]> {
  const pageSize = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]);
  const readPages = (label: string) => Number(new RegExp(`^${label}:\\s+(\\d+)`, "m").exec(vmStat)?.[1]);
  const usedPages =
    readPages("Anonymous pages") -
    readPages("Pages purgeable") +
    readPages("Pages wired down") +
    readPages("Pages occupied by compressor");
  const swapUsedMb = Number(/used = ([\d.]+)M/.exec(swapUsage)?.[1]);
  const pressure = PRESSURE_LEVELS[pressureLevel.trim()];
  if (!Number.isFinite(usedPages * pageSize) || !Number.isFinite(swapUsedMb) || !pressure)
    throw new Error("Can't read the memory numbers");
  return { usedBytes: usedPages * pageSize, totalBytes, pressure, swapUsedBytes: Math.round(swapUsedMb * 1024 * 1024) };
}

export async function readMemory(): Promise<ServerStatus["memory"]> {
  const [vmStat, pressureLevel, swapUsage] = await Promise.all([
    runCommand("/usr/bin/vm_stat", []),
    runCommand("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
    runCommand("/usr/sbin/sysctl", ["-n", "vm.swapusage"]),
  ]);
  return parseMemory(vmStat, pressureLevel, swapUsage, os.totalmem());
}

// `df` leaves out space the Mac would clear by itself, so it can say 18 GB free when there's 400.
// This asks for the number that Finder shows.
const DISK_SCRIPT = `
ObjC.import("Foundation");
const disk = $.NSURL.fileURLWithPath("/System/Volumes/Data");
const read = (key) => {
  const result = Ref();
  disk.getResourceValueForKeyError(result, key, null);
  return Number(ObjC.unwrap(result[0]));
};
JSON.stringify({
  freeBytes: read("NSURLVolumeAvailableCapacityForImportantUsageKey"),
  totalBytes: read("NSURLVolumeTotalCapacityKey"),
});`;

export async function readDisk(): Promise<ServerStatus["disk"]> {
  const disk = JSON.parse(await runCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", DISK_SCRIPT])) as {
    freeBytes: number | null;
    totalBytes: number | null;
  };
  if (!disk.freeBytes || !disk.totalBytes) throw new Error("Can't read the disk space");
  return { freeBytes: disk.freeBytes, totalBytes: disk.totalBytes };
}

/**
 * @param powerReport what `pmset -g batt` printed
 * @returns null if there's no battery
 */
export function parseBattery(powerReport: string): ServerStatus["battery"] {
  const percent = /InternalBattery.*?(\d+)%/.exec(powerReport)?.[1];
  return percent === undefined ? null : { percent: Number(percent), pluggedIn: powerReport.includes("'AC Power'") };
}

export async function readBattery(): Promise<ServerStatus["battery"]> {
  return parseBattery(await runCommand("/usr/bin/pmset", ["-g", "batt"]));
}

/**
 * Adds up what each app uses. An app like Chrome runs as dozens of processes, so they're counted
 * together under the app's own name.
 *
 * @param processList what `ps -Ao rss=,pcpu=,comm=` printed: memory in KB, CPU as a percent of one
 *   core, and the program's path
 */
export function parseAppUsage(processList: string, cores: number): AppUsage[] {
  const usageByName = new Map<string, AppUsage>();
  for (const line of processList.split("\n")) {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(.+)$/.exec(line);
    if (!match) continue;
    const [, memoryKb, cpuOfOneCore, programPath] = match as unknown as [string, string, string, string];
    const name = /\/([^/]+)\.app\//.exec(programPath)?.[1] ?? programPath.trim().split("/").at(-1)!;
    const usage = usageByName.get(name) ?? { name, memoryBytes: 0, cpuPercent: 0 };
    usage.memoryBytes += Number(memoryKb) * 1024;
    usage.cpuPercent += Number(cpuOfOneCore) / cores;
    usageByName.set(name, usage);
  }
  return [...usageByName.values()].map((usage) => ({ ...usage, cpuPercent: Math.round(usage.cpuPercent * 10) / 10 }));
}

export async function readAppUsage(): Promise<AppUsage[]> {
  return parseAppUsage(await runCommand("/bin/ps", ["-Ao", "rss=,pcpu=,comm="]), os.cpus().length);
}
