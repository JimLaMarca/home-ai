// read_file: read a text file from the user's docs folder, and nothing outside it.
// The folder check lives in ../shared/file-access.ts, shared with list_files.

import { readFile, stat } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DOCS_ROOT, PathError, resolveInsideRoot } from "../shared/file-access.ts";

const MAX_BYTES = 256 * 1024; // keep one file from flooding the model's context

export function registerReadFile(server: McpServer): void {
  server.registerTool(
    "read_file",
    {
      description:
        `Read a UTF-8 text file from the user's docs folder (${DOCS_ROOT}). ` +
        "Pass a path relative to that folder, e.g. 'notes/todo.md'. Paths outside it are rejected. " +
        "If you don't know the file's name, call list_files first.",
      // The SDK turns this zod shape into the JSON Schema that clients see in tools/list.
      inputSchema: { path: z.string().describe("File path, relative to the docs folder") },
    },
    async ({ path: requested }) => {
      try {
        const file = await resolveInsideRoot(DOCS_ROOT, requested);
        const info = await stat(file);
        if (!info.isFile()) throw new PathError(`Not a file: ${requested}`);
        if (info.size > MAX_BYTES) {
          throw new PathError(`File is ${info.size} bytes; the limit is ${MAX_BYTES}.`);
        }
        return { content: [{ type: "text", text: await readFile(file, "utf8") }] };
      } catch (err) {
        // isError: true tells the client the tool ran but failed. The harness passes the
        // message back to the model so it can correct itself (e.g. try another path).
        const message = err instanceof PathError ? err.message : `Read failed: ${String(err)}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
  );
}
