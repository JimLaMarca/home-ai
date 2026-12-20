// The sandbox check for read_file, kept apart from the MCP server so it can be tested alone.
//
// Two checks, because one is not enough:
//   1. Lexical: resolve the requested path against the root and make sure it stays inside.
//      This catches "../../etc/passwd" and "/etc/passwd".
//   2. Physical: resolve symlinks with realpath and check again. Without this, a symlink
//      inside the folder (notes -> /Users/jim/.ssh) would let a read escape.

import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export class PathError extends Error {}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

/** Returns the real, absolute path of `requested` if it lies inside `root`; throws PathError otherwise. */
export async function resolveInsideRoot(root: string, requested: string): Promise<string> {
  if (requested.includes("\0")) throw new PathError("Path contains a null byte.");

  const givenRoot = path.resolve(root);
  const realRoot = await realpath(givenRoot).catch(() => {
    throw new PathError(`Docs folder does not exist: ${root}`);
  });

  // Let the model say "~/home-ai-docs/x.md"; relative paths are taken relative to the root.
  // The root can have two spellings (on macOS /var is really /private/var), so the lexical
  // check accepts either one. The realpath check below is the strict one.
  const expanded = requested.replace(/^~(?=$|[\\/])/, os.homedir());
  const lexical = path.resolve(givenRoot, expanded);
  if (!isInside(givenRoot, lexical) && !isInside(realRoot, lexical)) {
    throw new PathError(`Access denied: ${requested} is outside ${root}.`);
  }

  const real = await realpath(lexical).catch(() => {
    throw new PathError(`File not found: ${requested}`);
  });
  if (!isInside(realRoot, real)) {
    throw new PathError(`Access denied: ${requested} links outside ${root}.`);
  }
  return real;
}
