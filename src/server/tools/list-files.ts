// list_files: shows what's in the user's docs folder, so the model can find files itself
// instead of asking you for exact names.
//
// Safety rules, on top of the shared folder check:
//   - Symlinks are listed only if they point inside the folder, and never followed into, so a
//     link can't leak names from outside or send the walk round in a loop.
//   - Hidden files (.DS_Store, .git, ...) are skipped: noise for the model.
//   - The listing stops after MAX_ENTRIES so a huge folder can't flood the model's context.

import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DOCS_ROOT, PathError, getRealRoot, resolveInsideRoot } from "../shared/file-access.ts";

const MAX_ENTRIES = 500;

export type Entry = { path: string; type: "file" | "folder"; size?: number };

type Listing = { entries: Entry[]; truncated: boolean };

/**
 * list_files: lists the docs folder (or a folder in it), with file sizes.
 *
 * @param server the MCP server to add the tool to
 */
export function registerListFiles(server: McpServer): void {
  server.registerTool(
    "list_files",
    {
      description:
        `List the files in the user's docs folder (${DOCS_ROOT}), with sizes. ` +
        "Use it to find out what files exist before reading them, rather than asking the user for file " +
        "names. Paths it returns can be passed straight to read_file.",
      annotations: { readOnlyHint: true }, // runs without asking the user
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe("Folder to list, relative to the docs folder. Omit for the whole docs folder."),
        recursive: z
          .boolean()
          .optional()
          .describe("Include files in subfolders (default true). Set false for just the top level."),
      },
    },
    async ({ path: requestedPath, recursive }) => {
      try {
        const listing = await listFiles(DOCS_ROOT, requestedPath ?? ".", { recursive: recursive ?? true });
        return { content: [{ type: "text", text: formatListing(listing) }] };
      } catch (error) {
        const message = error instanceof PathError ? error.message : `list_files failed: ${String(error)}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
  );
}

/**
 * Lists the files and folders under a folder in the docs root.
 *
 * @param root the docs folder
 * @param requestedPath the folder to list, relative to the root
 * @param options.recursive go into subfolders (default true)
 * @param options.maxEntries stop after this many entries (default 500)
 * @returns the entries, sorted so each folder's contents come right under it, and whether the
 *   list was cut short
 */
export async function listFiles(
  root: string,
  requestedPath = ".",
  { recursive = true, maxEntries = MAX_ENTRIES } = {},
): Promise<Listing> {
  const startFolder = await resolveInsideRoot(root, requestedPath);
  if (!(await stat(startFolder)).isDirectory()) throw new PathError(`Not a folder: ${requestedPath}`);
  const realRoot = await getRealRoot(root); // paths are shown relative to this

  const entries: Entry[] = [];
  let truncated = false;

  // Depth-first, sorted by name, so each folder's contents appear right under it.
  async function walkFolder(folder: string): Promise<void> {
    const items = (await readdir(folder, { withFileTypes: true }))
      .filter((item) => !item.name.startsWith("."))
      .sort((first, second) => first.name.localeCompare(second.name));

    for (const item of items) {
      if (entries.length >= maxEntries) {
        truncated = true;
        return;
      }
      const fullPath = path.join(folder, item.name);
      const relativePath = path.relative(realRoot, fullPath);

      if (item.isSymbolicLink()) {
        let target: string;
        try {
          target = await resolveInsideRoot(root, fullPath);
        } catch {
          continue; // points outside (or nowhere): leave it out entirely
        }
        const targetInfo = await stat(target);
        if (targetInfo.isDirectory()) {
          entries.push({ path: relativePath, type: "folder" });
        } else {
          entries.push({ path: relativePath, type: "file", size: targetInfo.size });
        }
      } else if (item.isDirectory()) {
        entries.push({ path: relativePath, type: "folder" });
        if (recursive) await walkFolder(fullPath);
      } else if (item.isFile()) {
        const fileInfo = await stat(fullPath);
        entries.push({ path: relativePath, type: "file", size: fileInfo.size });
      }
    }
  }

  await walkFolder(startFolder);
  return { entries, truncated };
}

/**
 * Turns a listing into the text the model reads: one path per line, then a count.
 */
export function formatListing({ entries, truncated }: Listing): string {
  if (entries.length === 0) return "(no files)";
  const lines = entries.map((entry) =>
    entry.type === "folder" ? `${entry.path}/` : `${entry.path}  (${formatSize(entry.size ?? 0)})`,
  );
  const fileCount = entries.filter((entry) => entry.type === "file").length;
  const folderCount = entries.length - fileCount;
  lines.push(`\n${pluralize(fileCount, "file")}, ${pluralize(folderCount, "folder")}`);
  if (truncated) lines.push(`Listing stopped at ${entries.length} entries; list a subfolder to see more.`);
  return lines.join("\n");
}

function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * "512 B", "2.0 KB", "1.3 MB"
 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
