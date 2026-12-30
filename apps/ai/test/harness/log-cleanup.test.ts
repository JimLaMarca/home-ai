import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { deleteOldLogs } from "../../harness/log-cleanup.ts";
import { Logger } from "../../harness/logger.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-cleanup-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const NOW = Date.parse("2026-03-31T12:00:00.000Z");

test("deletes logs older than the limit and nothing else", async () => {
  const logDir = mkdtempSync(path.join(folder, "logs-"));
  const oldLogs = ["2026-03-01T11-59-59-999Z-aaaa1111.jsonl", "2025-12-01T00-00-00-000Z-bbbb2222.jsonl"];
  const keptFiles = [
    "2026-03-01T12-00-00-000Z-cccc3333.jsonl", // exactly 30 days
    "2026-03-31T11-00-00-000Z-dddd4444.jsonl",
    "2020-01-01-my-notes.jsonl", // not one of our logs
    "2020-01-01T00-00-00-000Z-aaaa1111.jsonl.bak",
    "notes.txt",
  ];
  for (const fileName of [...oldLogs, ...keptFiles]) writeFileSync(path.join(logDir, fileName), "{}\n");

  assert.equal(await deleteOldLogs(logDir, 30, NOW), 2);
  assert.deepEqual(readdirSync(logDir).sort(), keptFiles.sort());
});

test("recognizes the file names Logger really uses", async () => {
  const logDir = mkdtempSync(path.join(folder, "logs-"));
  new Logger(logDir).log("run_start");
  const thirtyOneDaysFromNow = Date.now() + 31 * 24 * 60 * 60_000;
  assert.equal(await deleteOldLogs(logDir, 30), 0);
  assert.equal(await deleteOldLogs(logDir, 30, thirtyOneDaysFromNow), 1);
});

test("a missing logs folder is fine", async () => {
  assert.equal(await deleteOldLogs(path.join(os.tmpdir(), "home-ai-no-such-folder"), 30), 0);
});
