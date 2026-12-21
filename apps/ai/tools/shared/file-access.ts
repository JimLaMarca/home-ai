// The docs-folder sandbox, shared by every tool that touches files (read_file, list_files). Any
// new file tool should use resolveInsideRoot from here instead of doing its own path checks.
// One copy means one place to get right and one set of tests.

import { realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DOCS_ROOT = path.resolve(process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"));

export class PathError extends Error {}

function isInside(root: string, target: string): boolean {
  const relativePath = path.relative(root, target);
  if (relativePath === "") return true; // it's the root itself
  const goesUpAndOut = relativePath === ".." || relativePath.startsWith(`..${path.sep}`);
  return !goesUpAndOut && !path.isAbsolute(relativePath);
}

/**
 * @returns the root folder's real path, with symlinks resolved
 * @throws PathError if the folder doesn't exist
 */
export async function getRealRoot(root: string): Promise<string> {
  try {
    return await realpath(path.resolve(root));
  } catch {
    throw new PathError(`Docs folder does not exist: ${root}`);
  }
}

/**
 * Checks that a path the model asked for really is inside the docs folder. It does two checks,
 * because one isn't enough:
 *   1. By name: resolve the path against the root and make sure it stays inside. This catches
 *      "../../etc/passwd" and "/etc/passwd".
 *   2. On disk: resolve symlinks and check again. Without this, a symlink inside the folder
 *      (notes -> /Users/jim/.ssh) would let a read escape.
 *
 * @param root the docs folder
 * @param requested the path the model gave, relative to the root (a leading ~ works too)
 * @returns the real, absolute path, safe to read
 * @throws PathError if the path is outside the root, links outside it, or doesn't exist
 */
export async function resolveInsideRoot(root: string, requested: string): Promise<string> {
  if (requested.includes("\0")) throw new PathError("Path contains a null byte.");

  const givenRoot = path.resolve(root);
  const realRoot = await getRealRoot(root);

  // Let the model say "~/home-ai-docs/x.md"; other paths are taken relative to the root.
  // The root can have two spellings (on macOS /var is really /private/var), so the first check
  // accepts either one. The second check is the strict one.
  const withHomeExpanded = requested.replace(/^~(?=$|[\\/])/, os.homedir());
  const pathByName = path.resolve(givenRoot, withHomeExpanded);
  if (!isInside(givenRoot, pathByName) && !isInside(realRoot, pathByName)) {
    throw new PathError(`Access denied: ${requested} is outside ${root}.`);
  }

  let pathOnDisk: string;
  try {
    pathOnDisk = await realpath(pathByName);
  } catch {
    throw new PathError(`Not found: ${requested}`);
  }
  if (!isInside(realRoot, pathOnDisk)) {
    throw new PathError(`Access denied: ${requested} links outside ${root}.`);
  }
  return pathOnDisk;
}
