/**
 * Something wrong with the backups that an admin can fix, said in plain words. The home page shows it as it is.
 */
export class BackupProblem extends Error {}

/**
 * Says what went wrong with a backup, for the home page. Anything unexpected stays in the server's terminal, since it
 * can have file names in it.
 */
export function describeBackupProblem(error: unknown): string {
  if (error instanceof BackupProblem) return error.message;
  const { code } = error as NodeJS.ErrnoException;
  if (code === "EPERM" || code === "EACCES")
    return "macOS doesn't let home-ai use that folder. Allow it in System Settings, under Privacy & Security.";
  if (code === "EROFS") return "Nothing can be saved there.";
  if (code === "ENOSPC") return "There's no space left.";
  return "The server's terminal says why.";
}
