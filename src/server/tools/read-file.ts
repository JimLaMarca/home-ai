import { readFile, stat } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DOCS_ROOT, PathError, resolveInsideRoot } from "../shared/file-access.ts";

/**
 * Keeps one file from flooding the model's context.
 */
const MAX_BYTES = 256 * 1024;

/**
 * read_file: reads a text file from the user's docs folder, and nothing outside it.
 *
 * @param server the MCP server to add the tool to
 */
export function registerReadFile(server: McpServer): void {
  server.registerTool(
    "read_file",
    {
      description:
        `Read a UTF-8 text file from the user's docs folder (${DOCS_ROOT}). ` +
        "Pass a path relative to that folder, e.g. 'notes/todo.md'. Paths outside it are rejected. " +
        "If you don't know the file's name, call list_files first.",
      // The SDK turns this zod shape into the JSON Schema that clients see in tools/list.
      annotations: { readOnlyHint: true }, // runs without asking the user
      inputSchema: { path: z.string().describe("File path, relative to the docs folder") },
    },
    async ({ path: requestedPath }) => {
      try {
        const filePath = await resolveInsideRoot(DOCS_ROOT, requestedPath);
        const fileInfo = await stat(filePath);
        if (!fileInfo.isFile()) throw new PathError(`Not a file: ${requestedPath}`);
        if (fileInfo.size > MAX_BYTES) {
          throw new PathError(`File is ${fileInfo.size} bytes; the limit is ${MAX_BYTES}.`);
        }
        return { content: [{ type: "text", text: await readFile(filePath, "utf8") }] };
      } catch (error) {
        // isError: true tells the client the tool ran but failed. The harness passes the
        // message back to the model so it can correct itself (e.g. try another path).
        const message = error instanceof PathError ? error.message : `Read failed: ${String(error)}`;
        return { content: [{ type: "text", text: message }], isError: true };
      }
    },
  );
}
