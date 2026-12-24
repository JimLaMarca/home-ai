// No Node imports in here, since the home page uses it too.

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
