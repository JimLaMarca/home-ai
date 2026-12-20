import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { listLogs, readLog } from "../../src/api/logs.ts";

const dir = mkdtempSync(path.join(os.tmpdir(), "home-ai-logs-"));
const line = (o: object) => JSON.stringify(o) + "\n";
writeFileSync(
  path.join(dir, "2026-01-01T10-00-00-000Z-aaaa1111.jsonl"),
  line({ ts: "2026-01-01T10:00:00.000Z", event: "run_start" }) +
    line({ ts: "2026-01-01T10:00:01.000Z", event: "user_message" }) +
    line({ ts: "2026-01-01T10:00:02.000Z", event: "tool_call", ok: false }) +
    line({ ts: "2026-01-01T10:00:03.000Z", event: "model_error" }),
);
writeFileSync(
  path.join(dir, "2026-01-02T10-00-00-000Z-bbbb2222.jsonl"),
  line({ ts: "2026-01-02T10:00:00.000Z", event: "run_start" }) + '{"ts":"half a li',
);
writeFileSync(path.join(dir, "notes.txt"), "not a log");
writeFileSync(path.join(dir, "bad name!.jsonl"), "{}");

test("lists runs newest first with counts, ignoring other files", async () => {
  const logs = await listLogs(dir);
  assert.deepEqual(
    logs.map((l) => l.runId),
    ["2026-01-02T10-00-00-000Z-bbbb2222", "2026-01-01T10-00-00-000Z-aaaa1111"],
  );
  const older = logs[1]!;
  assert.equal(older.questions, 1);
  assert.equal(older.errors, 2);
  assert.equal(older.startedAt, "2026-01-01T10:00:00.000Z");
  assert.equal(older.lastAt, "2026-01-01T10:00:03.000Z");
});

test("keeps a half-written last line instead of failing", async () => {
  const events = await readLog(dir, "2026-01-02T10-00-00-000Z-bbbb2222");
  assert.equal(events?.length, 2);
  assert.equal(events?.[1]?.event, "unparsable_line");
});

test("refuses IDs that could name another file", async () => {
  assert.equal(await readLog(dir, "../../etc/passwd"), null);
  assert.equal(await readLog(dir, "..%2Fx"), null);
  assert.equal(await readLog(dir, "notes.txt"), null);
  assert.equal(await readLog(dir, "missing"), null);
});

test("an empty or missing folder lists nothing", async () => {
  assert.deepEqual(await listLogs(path.join(dir, "nope")), []);
});

test("getRunOwner reads the user from run_start; older runs have none", async () => {
  const { getRunOwner } = await import("../../src/api/logs.ts");
  assert.equal(getRunOwner([{ event: "run_start", user: "jim" }]), "jim");
  assert.equal(getRunOwner([{ event: "run_start", user: null }]), null);
  assert.equal(getRunOwner([{ event: "run_start" }]), null);
});
