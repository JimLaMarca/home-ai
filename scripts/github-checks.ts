import { z } from "zod";

const checkRunsSchema = z.object({
  check_runs: z.array(z.object({ status: z.string(), conclusion: z.string().nullable() })),
});

/**
 * @param remoteUrl a git address, like "https://github.com/someone/home-ai.git"
 * @returns like "someone/home-ai", or null if it isn't on GitHub
 */
export function getGitHubName(remoteUrl: string): string | null {
  return /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(remoteUrl)?.[1] ?? null;
}

/**
 * Asks GitHub if every check passed for a commit. Without a login, so it only works for a public repository.
 *
 * @returns false while the checks still run, when one failed, and when there are none
 * @throws if GitHub doesn't answer, or won't say
 */
export async function hasPassedChecks(githubName: string, commit: string): Promise<boolean> {
  const response = await fetch(`https://api.github.com/repos/${githubName}/commits/${commit}/check-runs`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "home-server" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} when asked about its checks`);
  return havePassed(checkRunsSchema.parse(await response.json()).check_runs);
}

/**
 * @returns whether there's at least one check, and all of them are done and fine
 */
export function havePassed(checks: { status: string; conclusion: string | null }[]): boolean {
  return (
    checks.length > 0 &&
    checks.every(
      ({ status, conclusion }) => status === "completed" && /^(success|skipped|neutral)$/.test(conclusion ?? ""),
    )
  );
}
