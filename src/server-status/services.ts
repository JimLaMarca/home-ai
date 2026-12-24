import type { AppUsage, ServiceStatus } from "../http/protocol.ts";
import { runCommand } from "./mac-readings.ts";

const REPLY_TIMEOUT_MS = 3000;
export type ServiceUrls = { ollamaUrl: string; kitchenUrl: string; familyHubUrl: string };

/**
 * Asks a service for a page.
 *
 * @returns its answer, or null if it's off or too slow to answer
 */
async function requestFrom(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(REPLY_TIMEOUT_MS) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

type OllamaModels = { models?: { name: string }[] };

/**
 * Checks Ollama, and which models it has in memory.
 */
export async function readOllama(ollamaUrl: string): Promise<{ service: ServiceStatus; loadedModels: string[] }> {
  const reply = (await requestFrom(new URL("/api/ps", ollamaUrl).href)) as OllamaModels | null;
  const loadedModels = (reply?.models ?? []).map((model) => model.name);
  return { service: { name: "Ollama", running: reply !== null, memoryBytes: null }, loadedModels };
}

const OLLAMA_PROGRAMS = ["Ollama", "ollama", "llama-server"]; // the Mac app, or a Homebrew install

/**
 * Adds up what Ollama and its models really use. Ollama's own number for a model can be far too
 * low (0.7 GB for Gemma, which takes 17), so this goes by what the Mac says.
 */
export function getOllamaMemory(apps: AppUsage[]): number | null {
  const programs = apps.filter((app) => OLLAMA_PROGRAMS.includes(app.name));
  return programs.length > 0 ? programs.reduce((sum, program) => sum + program.memoryBytes, 0) : null;
}

const UNIT_SIZES: Record<string, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 };

/**
 * Reads the first number in Docker's "343.8MiB / 1000MiB".
 */
export function parseDockerMemory(usage: string): number | null {
  const match = /^([\d.]+)([KMG]iB|B)/.exec(usage.trim());
  return match ? Math.round(Number(match[1]) * UNIT_SIZES[match[2]!]!) : null;
}

/**
 * Checks an app that runs in a container.
 *
 * @param checkUrl a page of the app's that answers with JSON when it's working
 * @param containerName its name in the app's docker-compose.yml
 */
async function readContainerApp(name: string, checkUrl: URL, containerName: string): Promise<ServiceStatus> {
  const [reply, dockerUsage] = await Promise.all([
    requestFrom(checkUrl.href),
    runCommand("docker", ["stats", "--no-stream", "--format", "{{.MemUsage}}", containerName]).catch(() => ""),
  ]);
  return { name, running: reply !== null, memoryBytes: parseDockerMemory(dockerUsage) };
}

export function readKitchen(kitchenUrl: string): Promise<ServiceStatus> {
  return readContainerApp("Kitchen", new URL("/api/app/about", kitchenUrl), "kitchen-mealie");
}

export function readFamilyHub(familyHubUrl: string): Promise<ServiceStatus> {
  return readContainerApp("Family Hub", new URL("/api/version", familyHubUrl), "family-hub");
}
