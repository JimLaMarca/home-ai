// File access for tools: the docs-folder sandbox, shared by every tool that touches files
// (read_file, list_files). Any new file tool should import from here rather than doing its
// own path checks. One copy means one place to get right and one set of tests.
//
// resolveInsideRoot does two checks, because one is not enough:
//   1. Lexical: resolve the requested path against the root and make sure it stays inside.
//      This catches "../../etc/passwd" and "/etc/passwd".
//   2. Physical: resolve symlinks with realpath and check again. Without this, a symlink
//      inside the folder (notes -> /Users/jim/.ssh) would let a read escape.

import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DOCS_ROOT = path.resolve(process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"));

export class PathError extends Error {}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

/** The root with symlinks resolved; throws PathError if it doesn't exist. */
export async function realRoot(root: string): Promise<string> {
  return realpath(path.resolve(root)).catch(() => {
    throw new PathError(`Docs folder does not exist: ${root}`);
  });
}

/** Returns the real, absolute path of `requested` if it lies inside `root`; throws PathError otherwise. */
export async function resolveInsideRoot(root: string, requested: string): Promise<string> {
  if (requested.includes("\0")) throw new PathError("Path contains a null byte.");

  const givenRoot = path.resolve(root);
  const resolvedRoot = await realRoot(root);

  // Let the model say "~/home-ai-docs/x.md"; relative paths are taken relative to the root.
  // The root can have two spellings (on macOS /var is really /private/var), so the lexical
  // check accepts either one. The realpath check below is the strict one.
  const expanded = requested.replace(/^~(?=$|[\\/])/, os.homedir());
  const lexical = path.resolve(givenRoot, expanded);
  if (!isInside(givenRoot, lexical) && !isInside(resolvedRoot, lexical)) {
    throw new PathError(`Access denied: ${requested} is outside ${root}.`);
  }

  const real = await realpath(lexical).catch(() => {
    throw new PathError(`Not found: ${requested}`);
  });
  if (!isInside(resolvedRoot, real)) {
    throw new PathError(`Access denied: ${requested} links outside ${root}.`);
  }
  return real;
}
