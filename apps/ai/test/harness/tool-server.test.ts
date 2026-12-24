import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { config } from "../../config.ts";
import { registerMcpTools } from "../../harness/mcp-tools.ts";
import { ToolRegistry } from "../../harness/registry.ts";
import { startToolServer } from "../../harness/tool-server.ts";

const signal = AbortSignal.timeout(30_000);

test("the real tool server starts, gets its settings, and starts again after it stops", async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-tool-server-"));
  const docsRoot = path.join(folder, "docs");
  // A program that runs the real one, and leaves its process ID so the test can stop it.
  const serverFile = path.join(folder, "server.ts");
  const realFile = path.resolve(import.meta.dirname, "../../tools/tools-server.ts");
  const pidFile = path.join(folder, "pid");
  writeFileSync(
    serverFile,
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nawait import(${JSON.stringify(realFile)});\n`,
  );
  const tools = { ...config.tools, docsRoot, sheets: "", jobsFolder: folder };
  const server = await startToolServer({ tools, toolTimeoutMs: 10_000 }, serverFile);
  try {
    assert.ok(server.registry.has("get_time"));
    const readTime = () => server.registry.callTool("get_time", { timeZone: "UTC" }, signal);
    assert.match((await readTime()).text, /UTC/);

    const { readFileSync } = await import("node:fs");
    const firstPid = Number(readFileSync(pidFile, "utf8"));
    process.kill(firstPid);
    while (isRunning(firstPid)) await new Promise((resolve) => setTimeout(resolve, 20));
    await new Promise((resolve) => setTimeout(resolve, 50)); // for home-ai to notice
    assert.match((await readTime()).text, /UTC/);
    assert.notEqual(Number(readFileSync(pidFile, "utf8")), firstPid);
  } finally {
    await server.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a tool that doesn't say who may use it stops home-ai from starting", async () => {
  const server = new McpServer({ name: "test", version: "0" });
  server.registerTool("read_secrets", { annotations: { readOnlyHint: true } }, () => ({ content: [] }));
  const client = new Client({ name: "test", version: "0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  await assert.rejects(
    registerMcpTools(new ToolRegistry(), () => client, 1000),
    /"read_secrets" doesn't say who may use it/,
  );
});
