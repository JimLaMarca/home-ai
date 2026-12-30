import { spawn } from "node:child_process";
import { mkdir, mkdtemp, open, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppEntry } from "../http/app-entry.ts";
import { copyUnusedData } from "./copy-data.ts";
import { runProgram } from "./run-program.ts";

const DOCKER_CHECK_MS = 30_000;
const COPY_TIMEOUT_MS = 10 * 60_000;
const DATA_SCRIPT = path.join(import.meta.dirname, "container-data.py");

/**
 * An app that keeps its data in a container.
 */
export type ContainerData = {
  appName: string;
  containerName: string;
  /**
   * where the data is on this computer
   */
  folder: string;
  /**
   * where the container sees it, like "/app/data"
   */
  mountedAt: string;
  /**
   * what the app refreshes by itself, by table (see ExternalApp)
   */
  refreshedRows?: Record<string, string>;
};

export function listContainerData(apps: AppEntry[]): ContainerData[] {
  return apps.flatMap((entry) => {
    const container = entry.kind === "external" ? entry.app.container : undefined;
    return container ? [{ appName: entry.name, containerName: container.name, ...container.data }] : [];
  });
}

/**
 * Whether a container is running. When Docker itself is off, nothing in it is either.
 */
export async function isContainerRunning(containerName: string): Promise<boolean> {
  const args = ["ps", "--filter", `name=^/?${containerName}$`, "--format", "{{.Names}}"];
  try {
    return (await runProgram("docker", args, DOCKER_CHECK_MS)).trim() === containerName;
  } catch (error) {
    if ((error as { killed?: boolean }).killed) throw new Error("Docker doesn't answer", { cause: error });
    return false;
  }
}

/**
 * Copies an app's data into a folder. The app keeps running, if it is.
 */
export async function copyContainerData(app: ContainerData, target: string): Promise<void> {
  if (!(await isContainerRunning(app.containerName))) return copyUnusedData(app.folder, target);
  await unpackFrom(
    "docker",
    ["exec", "--interactive", app.containerName, "python3", "-", "copy", app.mountedAt],
    target,
  );
}

/**
 * Has an app look through its own data, to see if anything changed.
 *
 * @returns a short text that's the same as long as nothing did, or null when the app is off
 */
export async function readContainerFingerprint(app: ContainerData): Promise<string | null> {
  if (!(await isContainerRunning(app.containerName))) return null;
  return readFingerprint("docker", ["exec", "--interactive", app.containerName, "python3", "-"], app);
}

/**
 * @param args everything before the script's own arguments
 */
export async function readFingerprint(
  program: string,
  args: string[],
  { mountedAt, refreshedRows = {} }: Pick<ContainerData, "mountedAt" | "refreshedRows">,
): Promise<string> {
  const folder = await mkdtemp(path.join(os.tmpdir(), "home-ai-fingerprint-"));
  const outputFile = path.join(folder, "output");
  try {
    await runDataScript(program, [...args, "fingerprint", mountedAt, JSON.stringify(refreshedRows)], outputFile);
    return (await readFile(outputFile, "utf8")).trim();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Runs the copy, and unpacks the tar file it prints.
 *
 * @throws if the program fails
 */
export async function unpackFrom(program: string, args: string[], target: string): Promise<void> {
  const tarFile = `${target}.tar`;
  try {
    await runDataScript(program, args, tarFile);
    await mkdir(target, { recursive: true, mode: 0o700 });
    await runProgram("tar", ["-xf", tarFile, "-C", target]);
  } finally {
    await rm(tarFile, { force: true });
  }
}

/**
 * Hands Python the script, and saves what it prints in a file.
 */
async function runDataScript(program: string, args: string[], outputFile: string): Promise<void> {
  const script = await open(DATA_SCRIPT);
  const output = await open(outputFile, "w", 0o600);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(program, args, { stdio: [script.fd, output.fd, "pipe"], timeout: COPY_TIMEOUT_MS });
      let complaint = "";
      child.stderr!.on("data", (chunk: Buffer) => {
        complaint = (complaint + chunk.toString()).slice(-2000);
      });
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`${program} failed: ${complaint}`))));
    });
  } finally {
    await Promise.all([script.close(), output.close()]);
  }
}
