import os from "node:os";
import type { AppUsage, BackupStatus, ServerStatus } from "../http/protocol.ts";
import { findOllamaLog } from "./find-log.ts";
import { findProblems } from "./find-problems.ts";
import { readAppUsage, readBattery, readCpu, readDisk, readMemory } from "./mac-readings.ts";
import { type OtherApp, readOtherApp } from "./other-apps.ts";
import { type ContainerApp, getOllamaMemory, readContainerApp, readOllama } from "./services.ts";

const TOP_APPS = 5;

function getTopApps(apps: AppUsage[], key: "memoryBytes" | "cpuPercent"): AppUsage[] {
  return apps.toSorted((first, second) => second[key] - first[key]).slice(0, TOP_APPS);
}

/**
 * Checks how this computer and the services on it are doing. It only looks, and changes nothing.
 * Takes a second or two, since it watches the CPU for a moment. One reading failing doesn't stop
 * the others.
 */
export async function readServerStatus(
  ollamaUrl: string,
  containerApps: ContainerApp[],
  backups: BackupStatus[] = [],
  otherApps: OtherApp[] = [],
): Promise<ServerStatus> {
  const [cpu, memory, disk, battery, apps, ollama, services, others] = await Promise.all([
    readCpu(),
    readMemory().catch(() => null),
    readDisk().catch(() => null),
    readBattery().catch(() => null),
    readAppUsage().catch(() => []),
    readOllama(ollamaUrl),
    Promise.all(containerApps.map(readContainerApp)),
    Promise.all(otherApps.map(readOtherApp)),
  ]);
  const readings = {
    checkedAt: new Date().toISOString(),
    homeUptimeSec: Math.round(process.uptime()),
    macUptimeSec: Math.round(os.uptime()),
    cpu,
    memory,
    disk,
    battery,
    services: [
      { ...ollama.service, memoryBytes: getOllamaMemory(apps), hasLog: findOllamaLog() !== null },
      ...services,
      ...others,
    ],
    backups,
    loadedModels: ollama.loadedModels,
    topByMemory: getTopApps(apps, "memoryBytes"),
    topByCpu: getTopApps(apps, "cpuPercent"),
  };
  return { ...readings, problems: findProblems(readings) };
}

/**
 * Makes a reader that shares one check between everyone who asks at about the same time, so a few
 * open home pages don't each start their own.
 *
 * @param keepMs how long a finished check can be handed out again
 */
export function shareReadings(readStatus: () => Promise<ServerStatus>, keepMs = 5000): () => Promise<ServerStatus> {
  let latest: Promise<ServerStatus> | null = null;
  return () => {
    if (latest) return latest;
    const current = readStatus();
    latest = current;
    const forget = () => {
      if (latest === current) latest = null;
    };
    current.then(() => setTimeout(forget, keepMs).unref(), forget);
    return current;
  };
}
