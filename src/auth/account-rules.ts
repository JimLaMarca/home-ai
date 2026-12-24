// What usernames and passwords have to look like. The pages use this too, so nobody has to wait
// for the server to find out. The server always checks again.

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
const USERNAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;

export function normalizeUsername(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * @returns why it can't be a username, or null if it's fine
 */
export function getUsernameProblem(username: string): string | null {
  if (USERNAME.test(normalizeUsername(username))) return null;
  return "Usernames are 1-32 characters: letters, digits, '.', '_' or '-', starting with a letter or digit.";
}

/**
 * @returns why the password isn't allowed, or null if it's fine
 */
export function getPasswordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/^(.)\1*$/.test(password)) return "Don't use one repeated character.";
  return null;
}
