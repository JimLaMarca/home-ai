import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { PathError, resolveInsideRoot } from "./shared/file-access.ts";

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * read_file: reads a text file from the user's docs folder, and nothing outside it. A long file comes in parts,
 * since the model can only take in so much at once.
 *
 * @param docsRoot the only folder it can read from
 * @param maxCharacters the most one part can be
 */
export function createReadFileTool(docsRoot: string, maxCharacters: number): ToolDefinition {
  return defineTool({
    name: "read_file",
    description:
      `Read a UTF-8 text file from the user's docs folder (${docsRoot}). ` +
      "Pass a path relative to that folder, e.g. 'notes/todo.md'. Paths outside it are rejected. " +
      "If you don't know the file's name, call list_files first. A long file comes in parts, and says how to get the next one.",
    access: "admin",
    haiku: "files",
    changesThings: false,
    failure: "Couldn't read the file",
    input: {
      path: z.string().describe("File path, relative to the docs folder"),
      startAt: z.number().int().min(0).default(0).describe("Where to start, for the next part of a long file"),
    },
    async run({ path: requestedPath, startAt }) {
      const filePath = await resolveInsideRoot(docsRoot, requestedPath);
      const fileInfo = await stat(filePath);
      if (!fileInfo.isFile()) throw new PathError(`Not a file: ${requestedPath}`);
      if (fileInfo.size > MAX_BYTES) throw new PathError(`File is ${fileInfo.size} bytes; the limit is ${MAX_BYTES}.`);
      return cutPart(await readFile(filePath, "utf8"), startAt, maxCharacters);
    },
  });
}

/**
 * Cuts one part out of a long text, at a line break where possible, and says how to get the next one.
 */
export function cutPart(text: string, startAt: number, maxCharacters: number): string {
  if (startAt > 0 && startAt >= text.length) return "(That's past the end of the file.)";
  if (text.length - startAt <= maxCharacters) return text.slice(startAt);
  const lastLineBreak = text.lastIndexOf("\n", startAt + maxCharacters);
  const end = lastLineBreak > startAt + maxCharacters * 0.8 ? lastLineBreak + 1 : startAt + maxCharacters;
  return `${text.slice(startAt, end)}\n\n(There's more. This was up to character ${end} of ${text.length}. For the next part, call read_file again with startAt ${end}.)`;
}
