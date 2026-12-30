// No Node imports in here, since the home page uses it too.

import type { BackupStatus } from "../http/protocol.ts";

/**
 * Memory is counted in 1024s, like Activity Monitor does.
 */
export function formatMemory(bytes: number): string {
  const gigabytes = bytes / 1024 ** 3;
  return gigabytes >= 1 ? `${gigabytes.toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

/**
 * Disk space is counted in 1000s, like Finder does.
 */
export function formatDisk(bytes: number): string {
  return `${Math.round(bytes / 1e9)} GB`;
}

/**
 * Says when the last backup to each place was, like "backed up to the drive 5 hours ago". A place that can't be read
 * is left out, since there may be backups on it. Its problem says what's wrong.
 */
export function describeBackups(backups: BackupStatus[], now = Date.now()): string[] {
  return backups.flatMap(({ name, savedAt, isUnchanged, problem }) => {
    const note = isUnchanged ? ", nothing new since" : "";
    if (savedAt) return [`backed up to ${name} ${formatUptime((now - Date.parse(savedAt)) / 1000)} ago${note}`];
    return problem ? [] : [`not backed up to ${name} yet`];
  });
}

/**
 * @returns like "48 days", "5 hours" or "12 minutes"
 */
export function formatUptime(seconds: number): string {
  const [amount, unit] =
    seconds >= 86_400
      ? [seconds / 86_400, "day"]
      : seconds >= 3600
        ? [seconds / 3600, "hour"]
        : [seconds / 60, "minute"];
  const whole = Math.floor(amount as number);
  return `${whole} ${unit}${whole === 1 ? "" : "s"}`;
}
