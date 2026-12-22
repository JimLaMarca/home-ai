// Watches the computer's memory while a setup is being measured. Runs as its own process, so a
// busy benchmark can't make it miss anything:
//   node bench/sampler.ts <runner's process ID> <output file>
//
// Once a second it writes a line of readings. It tells the benchmark to stop when memory gets
// dangerously low, before the whole computer freezes.

import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";
import { statfs } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const [runnerPid, outputFile] = [Number(process.argv[2]), process.argv[3]!];

const GIGABYTE = 1024 ** 3;
const CRITICAL_PRESSURE = 4; // what macOS reports: 1 is normal, 2 is a warning, 4 is critical
const MAX_CRITICAL_SECONDS = 5;
const MAX_SWAP_GROWTH = 6 * GIGABYTE;
const MIN_FREE_DISK = 6 * GIGABYTE;
const FOOTPRINT_EVERY = 3; // readings; it's slower than the others

export type Sample = {
  at: number;
  pressure: number;
  /**
   * How much memory macOS thinks is available, in percent
   */
  freePercent: number;
  swapBytes: number;
  swapOuts: number;
  wiredBytes: number;
  compressedBytes: number;
  runnerBytes?: number;
  /**
   * How long the readings took. Normally well under 0.1 s, so a big number means the computer is stuck.
   */
  readMs: number;
  /**
   * How late this reading started
   */
  lateMs: number;
};

/**
 * Finds a process and everything it started, since Ollama runs each model in its own process.
 */
async function listProcessTree(rootPid: number): Promise<number[]> {
  const { stdout } = await run("ps", ["-axo", "pid=,ppid="]);
  const processes = stdout.trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number) as [number, number]);
  const tree = [rootPid];
  for (const parent of tree) tree.push(...processes.filter(([, parentPid]) => parentPid === parent).map(([pid]) => pid));
  return tree;
}

/**
 * The memory a program really takes up, as Activity Monitor counts it.
 */
async function readFootprint(rootPid: number): Promise<number> {
  const pids = await listProcessTree(rootPid);
  const { stdout } = await run("top", ["-l", "1", "-stats", "pid,mem", ...pids.flatMap((pid) => ["-pid", String(pid)])]);
  const units: Record<string, number> = { K: 1024, M: 1024 ** 2, G: GIGABYTE };
  const sizes = [...stdout.matchAll(/^\d+\s+(\d+)([KMG])/gm)].map((match) => Number(match[1]) * units[match[2]!]!);
  return sizes.reduce((total, size) => total + size, 0);
}

async function readMemory(): Promise<Omit<Sample, "at" | "readMs" | "lateMs" | "runnerBytes">> {
  const [sysctl, vmStat] = await Promise.all([
    run("sysctl", ["-n", "kern.memorystatus_vm_pressure_level", "kern.memorystatus_level", "vm.swapusage"]),
    run("vm_stat", []),
  ]);
  const [pressure, freePercent, swap] = sysctl.stdout.trim().split("\n");
  const pageSize = Number(/page size of (\d+)/.exec(vmStat.stdout)![1]);
  const readPages = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(vmStat.stdout)?.[1] ?? 0);
  return {
    pressure: Number(pressure),
    freePercent: Number(freePercent),
    swapBytes: Number(/used = ([\d.]+)M/.exec(swap!)![1]) * 1024 ** 2,
    swapOuts: readPages("Swapouts"),
    wiredBytes: readPages("Pages wired down") * pageSize,
    compressedBytes: readPages("Pages occupied by compressor") * pageSize,
  };
}

let expectedAt = Date.now();
let startSwap: number | null = null;
let criticalSince: number | null = null;
let count = 0;
let runnerBytes: number | undefined;

while (process.connected) {
  const at = Date.now();
  const lateMs = Math.max(0, at - expectedAt);
  try {
    const memory = await readMemory();
    const readMs = Date.now() - at;
    if (count++ % FOOTPRINT_EVERY === 0) runnerBytes = await readFootprint(runnerPid).catch(() => undefined);
    const sample: Sample = { at, ...memory, runnerBytes, readMs, lateMs };
    appendFileSync(outputFile, `${JSON.stringify(sample)}\n`);

    startSwap ??= memory.swapBytes;
    criticalSince = memory.pressure >= CRITICAL_PRESSURE ? (criticalSince ?? at) : null;
    const disk = await statfs("/System/Volumes/Data");
    if (criticalSince !== null && at - criticalSince > MAX_CRITICAL_SECONDS * 1000) stopBenchmark("memory pressure was critical");
    if (memory.swapBytes - startSwap > MAX_SWAP_GROWTH) stopBenchmark("swap grew by more than 6 GB");
    if (disk.bavail * disk.bsize < MIN_FREE_DISK) stopBenchmark("less than 6 GB of disk was left");
  } catch (error) {
    appendFileSync(outputFile, `${JSON.stringify({ at, error: String(error) })}\n`);
  }
  expectedAt = Math.max(Date.now(), at + 1_000);
  await new Promise((resolve) => setTimeout(resolve, expectedAt - Date.now()));
}

function stopBenchmark(reason: string): void {
  process.send?.({ stop: reason });
}
