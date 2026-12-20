// Password hashing with scrypt, which is built into Node.
//
// We never store a password, only a salted, deliberately slow hash of it: about a tenth of a
// second per guess on this machine, which makes guessing from a stolen users.json impractical.
// Stored format: scrypt$N$r$p$<salt>$<hash>, so the cost can be raised later and old hashes
// still verify.

import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

/**
 * Node's scrypt, wrapped so it can be awaited.
 */
function runScrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/**
 * scrypt's cost settings. N, r and p are scrypt's own names: work factor, block size, parallelism.
 */
const COST = { N: 2 ** 15, r: 8, p: 1 };
const KEY_LENGTH = 32;
const MAX_MEMORY = 64 * 1024 * 1024; // scrypt needs 128·N·r bytes = 32 MiB at this cost

const MIN_PASSWORD_LENGTH = 10;

/**
 * Hashes a new password for storing, with a fresh random salt.
 *
 * @returns the hash to store, in the scrypt$N$r$p$salt$hash format
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await runScrypt(password, salt, KEY_LENGTH, { ...COST, maxmem: MAX_MEMORY });
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64"), hash.toString("base64")].join("$");
}

/**
 * Checks a password against a stored hash.
 *
 * @param password what the person typed
 * @param storedHash from users.json, in the scrypt$N$r$p$salt$hash format
 * @returns true if it matches; false for a wrong password or a hash in the wrong format
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [algorithm, workFactor, blockSize, parallelism, saltBase64, hashBase64] = storedHash.split("$");
  if (algorithm !== "scrypt" || !saltBase64 || !hashBase64) return false;
  const expected = Buffer.from(hashBase64, "base64");
  const actual = await runScrypt(password, Buffer.from(saltBase64, "base64"), expected.length, {
    N: Number(workFactor),
    r: Number(blockSize),
    p: Number(parallelism),
    maxmem: MAX_MEMORY,
  });
  return timingSafeEqual(actual, expected); // constant time: no hints from response timing
}

/**
 * @returns why the password is too weak, or null if it's fine
 */
export function getPasswordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (/^(.)\1*$/.test(password)) return "Don't use one repeated character.";
  return null;
}
