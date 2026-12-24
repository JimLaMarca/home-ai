import type { Job } from "../../jobs/job.ts";

/**
 * A job to test with: a briefing for Jim, every Monday at 7 AM.
 *
 * @param changes what should be different about it
 */
export function buildSampleJob(changes: Partial<Job> = {}): Job {
  return {
    name: "Weekly briefing",
    days: ["Monday"],
    time: "07:00",
    instructions: "Write a briefing for the next 7 days: calendar events, open to-dos, then the weather",
    nextTimeOnly: [],
    sendTo: ["Jim"],
    scheduledAt: Date.now(),
    ...changes,
  };
}
