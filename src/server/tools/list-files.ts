// list_files: show what's in the user's docs folder, so the model can find files by itself
// instead of asking the user for exact names.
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
import { DOCS_ROOT, PathError, realRoot, resolveInsideRoot } from "../shared/file-access.ts";

const MAX_ENTRIES = 500;

export type Entry = { path: string; type: "file" | "folder"; size?: number };

export function registerListFiles(server: McpServer): void {
  server.registerTool(
    "list_files",
    {
      description:
        `List the files in the user's docs folder (${DOCS_ROOT}), with sizes. ` +
        "Use it to find out what files exist before reading them. Paths it returns can be passed " +
        "straight to read_file.",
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
    async ({ path: requested, recursive }) => {
      try {
        const result = await listFiles(DOCS_ROOT, requested ?? ".", { recursive: recursive ?? true });
        return { content: [{ type: "text", text: formatListing(result) }] };
      } catch (err) {
        const message = err instanceof PathError ? err.message : `list_files failed: ${String(err)}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
  );
}

export async function listFiles(
  root: string,
  requested = ".",
  { recursive = true, maxEntries = MAX_ENTRIES } = {},
): Promise<{ entries: Entry[]; truncated: boolean }> {
  const start = await resolveInsideRoot(root, requested);
  if (!(await stat(start)).isDirectory()) throw new PathError(`Not a folder: ${requested}`);
  const base = await realRoot(root); // paths are shown relative to this

  const entries: Entry[] = [];
  let truncated = false;

  // Depth-first, sorted by name, so each folder's contents appear right under it.
  async function walk(dir: string): Promise<void> {
    const items = (await readdir(dir, { withFileTypes: true }))
      .filter((d) => !d.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const item of items) {
      if (entries.length >= maxEntries) {
        truncated = true;
        return;
      }
      const full = path.join(dir, item.name);
      const rel = path.relative(base, full);

      if (item.isSymbolicLink()) {
        let target: string;
        try {
          target = await resolveInsideRoot(root, full);
        } catch {
          continue; // points outside (or nowhere): leave it out entirely
        }
        const info = await stat(target);
        entries.push(info.isDirectory() ? { path: rel, type: "folder" } : { path: rel, type: "file", size: info.size });
      } else if (item.isDirectory()) {
        entries.push({ path: rel, type: "folder" });
        if (recursive) await walk(full);
      } else if (item.isFile()) {
        entries.push({ path: rel, type: "file", size: (await stat(full)).size });
      }
    }
  }

  await walk(start);
  return { entries, truncated };
}

export function formatListing({ entries, truncated }: { entries: Entry[]; truncated: boolean }): string {
  if (entries.length === 0) return "(no files)";
  const lines = entries.map((e) => (e.type === "folder" ? `${e.path}/` : `${e.path}  (${formatSize(e.size ?? 0)})`));
  const files = entries.filter((e) => e.type === "file").length;
  const folders = entries.length - files;
  lines.push(`\n${files} file${files === 1 ? "" : "s"}, ${folders} folder${folders === 1 ? "" : "s"}`);
  if (truncated) lines.push(`Listing stopped at ${entries.length} entries; list a subfolder to see more.`);
  return lines.join("\n");
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
