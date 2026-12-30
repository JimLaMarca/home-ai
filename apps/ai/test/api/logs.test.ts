import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  deleteLog,
  findChanges,
  listChanges,
  listLogs,
  mightStillBeRunning,
  readLog,
  summarizeLog,
} from "../../api/logs.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-logs-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const dir = mkdtempSync(path.join(folder, "logs-"));
const line = (o: object) => `${JSON.stringify(o)}\n`;
writeFileSync(
  path.join(dir, "2026-01-01T10-00-00-000Z-aaaa1111.jsonl"),
  line({ ts: "2026-01-01T10:00:00.000Z", event: "run_start" }) +
    line({ ts: "2026-01-01T10:00:01.000Z", event: "user_message" }) +
    line({ ts: "2026-01-01T10:00:02.000Z", event: "tool_call", ok: false }) +
    line({ ts: "2026-01-01T10:00:03.000Z", event: "model_error" }),
);
writeFileSync(
  path.join(dir, "2026-01-02T10-00-00-000Z-bbbb2222.jsonl"),
  `${line({ ts: "2026-01-02T10:00:00.000Z", event: "run_start" })}{"ts":"half a li`,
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
  const { getRunOwner } = await import("../../api/logs.ts");
  assert.equal(getRunOwner([{ event: "run_start", user: "jim" }]), "jim");
  assert.equal(getRunOwner([{ event: "run_start", user: null }]), null);
  assert.equal(getRunOwner([{ event: "run_start" }]), null);
});

test("a run has ended once it writes run_end", () => {
  assert.equal(summarizeLog("a", [{ event: "run_start" }]).ended, false);
  assert.equal(summarizeLog("a", [{ event: "run_start" }, { event: "run_end" }]).ended, true);
});

test("a run that hasn't ended might still be running, until it's older than the run cap", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const thirtyMinutes = 30 * 60_000;
  assert.equal(mightStillBeRunning({ ended: true, lastAt: "2026-01-01T11:59:00Z" }, now, thirtyMinutes), false);
  assert.equal(mightStillBeRunning({ ended: false, lastAt: "2026-01-01T11:59:00Z" }, now, thirtyMinutes), true);
  assert.equal(mightStillBeRunning({ ended: false, lastAt: "2026-01-01T11:00:00Z" }, now, thirtyMinutes), false);
  assert.equal(mightStillBeRunning({ ended: false, lastAt: null }, now, thirtyMinutes), true); // can't tell, so play safe
});

test("deletes a log, and refuses IDs that could name another file", async () => {
  const deleteDir = mkdtempSync(path.join(folder, "delete-"));
  const logFile = path.join(deleteDir, "2026-01-03T10-00-00-000Z-cccc3333.jsonl");
  writeFileSync(logFile, line({ event: "run_start" }));
  writeFileSync(path.join(deleteDir, "keep.txt"), "not a log");

  assert.equal(await deleteLog(deleteDir, "../keep"), false);
  assert.equal(await deleteLog(deleteDir, "keep.txt"), false);
  assert.equal(await deleteLog(deleteDir, "no-such-run"), false);
  assert.equal(await deleteLog(deleteDir, "2026-01-03T10-00-00-000Z-cccc3333"), true);
  assert.equal(existsSync(logFile), false);
  assert.equal(existsSync(path.join(deleteDir, "keep.txt")), true);
});

test("findChanges keeps only approved tool calls that worked", () => {
  const events = [
    { ts: "2026-12-20T07:00:00.000Z", event: "run_start", user: "jim" },
    { ts: "2026-12-20T07:01:00.000Z", event: "tool_call", tool: "read_grocery_list", args: {}, ok: true },
    {
      ts: "2026-12-20T07:02:00.000Z",
      event: "tool_call",
      tool: "add_grocery_items",
      args: { items: ["milk"] },
      ok: true,
      approval: "approved",
      result: "Added: milk",
    },
    {
      ts: "2026-12-20T07:03:00.000Z",
      event: "tool_call",
      tool: "add_grocery_items",
      args: { items: ["eggs"] },
      ok: false,
      approval: "declined",
    },
    {
      ts: "2026-12-20T07:04:00.000Z",
      event: "tool_call",
      tool: "check_off_grocery_items",
      args: { items: ["milk"] },
      ok: true,
      approval: "allowed_for_chat",
      result: "Checked off: milk",
    },
  ];
  assert.deepEqual(
    findChanges("run1", events).map((change) => [change.user, change.tool, change.approval, change.result]),
    [
      ["jim", "add_grocery_items", "approved", "Added: milk"],
      ["jim", "check_off_grocery_items", "allowed_for_chat", "Checked off: milk"],
    ],
  );
});

test("changes come from every run, not just the 200 the Logs tab lists", async () => {
  const busyDir = mkdtempSync(path.join(folder, "busy-"));
  const change = {
    ts: "2026-01-01T00:00:00.000Z",
    event: "tool_call",
    tool: "add_grocery_items",
    ok: true,
    approval: "approved",
  };
  writeFileSync(path.join(busyDir, "2026-01-01T00-00-00-000Z-aaaa1111.jsonl"), line(change));
  for (let index = 0; index < 200; index++) {
    writeFileSync(
      path.join(busyDir, `2026-01-02T00-00-00-${String(index).padStart(3, "0")}Z-bbbb2222.jsonl`),
      line({ event: "run_start" }),
    );
  }
  assert.equal((await listLogs(busyDir)).length, 200);
  assert.equal((await listChanges(busyDir)).length, 1);
});
