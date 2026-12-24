import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { z } from "zod";

/**
 * A small file with something saved in it. Only your account can read it.
 *
 * A missing file counts as empty, but one that can't be read never does: the next save would replace everything
 * in it.
 */
export class JsonFile<Data> {
  readonly file: string;
  #schema: z.ZodType<Data>;
  #empty: Data;

  /**
   * @param schema checks what's in the file
   * @param empty what it holds before anything is saved
   */
  constructor(file: string, schema: z.ZodType<Data>, empty: Data) {
    this.file = file;
    this.#schema = schema;
    this.#empty = empty;
  }

  /**
   * @throws if the file is broken
   */
  read(): Data {
    if (!existsSync(this.file)) return this.#empty;
    try {
      return this.#schema.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (error) {
      throw new Error(`${this.file} is broken. Fix it, or move it away to start over.`, { cause: error });
    }
  }

  /**
   * Saves in one step, so a crash halfway can't leave half a file.
   */
  save(data: Data): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const unfinishedFile = `${this.file}.${process.pid}.tmp`;
    writeFileSync(unfinishedFile, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameSync(unfinishedFile, this.file);
  }

  delete(): void {
    rmSync(this.file, { force: true });
  }
}
