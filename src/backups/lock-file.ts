import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { open, rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { parseKey } from "./key.ts";

/**
 * What every locked file starts with. The 1 is for this way of locking, in case there's ever another.
 */
const FILE_START = Buffer.from("HOMEAI-BACKUP-1\n");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = FILE_START.length + NONCE_BYTES;

export class WrongKeyError extends Error {}

/**
 * Locks a file (AES-256-GCM), so it can be somewhere other people could get at. It never has the whole file in memory,
 * since the photos in Kitchen can add up.
 */
export async function lockFile(plainFile: string, lockedFile: string, key: string): Promise<void> {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", parseKey(key), nonce);
  cipher.setAAD(FILE_START);
  await pipeline(
    createReadStream(plainFile),
    async function* (chunks: AsyncIterable<Buffer>) {
      yield Buffer.concat([FILE_START, nonce]);
      for await (const chunk of chunks) yield cipher.update(chunk);
      yield cipher.final();
      yield cipher.getAuthTag();
    },
    createWriteStream(lockedFile, { mode: 0o600 }),
  );
}

/**
 * Opens a locked file.
 *
 * @throws if it's the wrong key, or if even one byte of the file changed. Then there's no plain file either.
 */
export async function unlockFile(lockedFile: string, plainFile: string, key: string): Promise<void> {
  const { nonce, tag, tagStart } = await readLock(lockedFile);
  const decipher = createDecipheriv("aes-256-gcm", parseKey(key), nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(FILE_START);
  decipher.setAuthTag(tag);
  // An empty range isn't allowed, but a locked archive is never empty.
  const contents = createReadStream(lockedFile, { start: HEADER_BYTES, end: tagStart - 1 });
  try {
    await pipeline(contents, decipher, createWriteStream(plainFile, { mode: 0o600 }));
  } catch (error) {
    await rm(plainFile, { force: true });
    if ((error as NodeJS.ErrnoException).syscall) throw error; // the disk, and not the key
    throw new WrongKeyError("This key doesn't open that backup, or the file is damaged.", { cause: error });
  }
}

async function readLock(lockedFile: string): Promise<{ nonce: Buffer; tag: Buffer; tagStart: number }> {
  const file = await open(lockedFile);
  try {
    const tagStart = (await file.stat()).size - TAG_BYTES;
    const header = Buffer.alloc(HEADER_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    await file.read(header, 0, HEADER_BYTES, 0);
    if (tagStart <= HEADER_BYTES || !header.subarray(0, FILE_START.length).equals(FILE_START))
      throw new Error("That isn't a backup of home-ai.");
    await file.read(tag, 0, TAG_BYTES, tagStart);
    return { nonce: header.subarray(FILE_START.length), tag, tagStart };
  } finally {
    await file.close();
  }
}

/**
 * Boils a file down to a short text, to check that two are the same.
 */
export async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}
