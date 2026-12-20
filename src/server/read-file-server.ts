// A standalone MCP server with one tool, read_file.
//
// The harness starts this as a child process and talks to it over stdio (JSON-RPC on
// stdin/stdout). Because stdout IS the protocol channel, this file must never console.log:
// anything diagnostic goes to stderr.

import { readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PathError, resolveInsideRoot } from "./paths.ts";

const ROOT = path.resolve(process.env.HOME_AI_DOCS ?? path.join(os.homedir(), "home-ai-docs"));
const MAX_BYTES = 256 * 1024; // keep one file from flooding the model's context

const server = new McpServer({ name: "home-ai-docs", version: "0.1.0" });

server.registerTool(
  "read_file",
  {
    description:
      `Read a UTF-8 text file from the user's docs folder (${ROOT}). ` +
      "Pass a path relative to that folder, e.g. 'notes/todo.md'. Paths outside it are rejected.",
    // The SDK turns this zod shape into the JSON Schema that clients see in tools/list.
    inputSchema: { path: z.string().describe("File path, relative to the docs folder") },
  },
  async ({ path: requested }) => {
    try {
      const file = await resolveInsideRoot(ROOT, requested);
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

await server.connect(new StdioServerTransport());
console.error(`[read-file-server] serving ${ROOT}`);
