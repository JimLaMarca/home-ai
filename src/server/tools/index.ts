// Every tool the server offers. To add one:
//   1. Create src/server/tools/<name>.ts exporting a register<Name>(server) function
//      (copy get-time.ts as a template).
//   2. Add it to the list below.
//   3. Add test/tools/<name>.test.ts for its logic.
// The harness needs no change: it discovers tools from the server at startup.
//
// This folder holds tools only, one per file. Helpers that several tools use (like the docs
// folder check) go in ../shared/, so every file here is something the model can call.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerFetchPage } from "./fetch-page.ts";
import { registerGetTime } from "./get-time.ts";
import { registerGroceryList } from "./grocery-list.ts";
import { registerListFiles } from "./list-files.ts";
import { registerReadFile } from "./read-file.ts";
import { registerReadSheet } from "./read-sheet.ts";

export const allTools: Array<(server: McpServer) => void> = [
  registerListFiles,
  registerReadFile,
  registerGetTime,
  registerFetchPage,
  registerReadSheet,
  registerGroceryList,
];
