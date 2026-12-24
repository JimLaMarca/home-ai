import { spawnSync } from "node:child_process";
import path from "node:path";
import { config } from "../config.ts";

export type ComposeAction = "up" | "down";

/**
 * Reads what to do from the command line, for an app's compose.ts. Stops with a hint if it isn't "up" or "down".
 *
 * @param appId the app's short name, which its npm scripts start with
 */
export function readComposeAction(appId: string): ComposeAction {
  const action = process.argv[2];
  if (action === "up" || action === "down") return action;
  console.error(`Use: npm run ${appId}:up | npm run ${appId}:down`);
  process.exit(1);
}

type ComposeOptions = {
  action: ComposeAction;
  /**
   * the folder with the app's docker-compose.yml
   */
  folder: string;
  /**
   * fills in the ${...} values in that file
   */
  env: Record<string, string>;
  /**
   * parts of the file that only run when they're named
   */
  profiles?: string[];
  /**
   * for an app that only reads its settings file when its container is made
   */
  alwaysRecreate?: boolean;
};

/**
 * Starts or stops an app's containers with Docker, and ends this program when that's done. Starting waits until
 * the app says it's ready.
 */
export function runCompose({ action, folder, env, profiles = [], alwaysRecreate = false }: ComposeOptions): never {
  const result = spawnSync(
    "docker",
    [
      "compose",
      // Compose reads a nearby .env on its own. Ours has secrets the apps don't need, so they get none.
      ...["--env-file", "/dev/null"],
      ...["--file", path.join(folder, "docker-compose.yml")],
      ...profiles.flatMap((profile) => ["--profile", profile]),
      ...(action === "up" ? ["up", "--detach", "--wait", ...(alwaysRecreate ? ["--force-recreate"] : [])] : ["down"]),
    ],
    { stdio: "inherit", env: { ...process.env, APP_TIME_ZONE: config.timeZone, ...env } },
  );
  if (result.error)
    console.error(`Couldn't run docker (${result.error.message}). Is OrbStack or Docker Desktop installed?`);
  process.exit(result.status ?? 1);
}
