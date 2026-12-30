import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { mergeContainerOutput } from "../../src/server-status/container-log.ts";
import { readAppLog } from "../../src/server-status/find-log.ts";
import { formatLogTime } from "../../src/server-status/log-text.ts";
import { describeHomeServer } from "../../src/server-status/other-apps.ts";
import { readLog } from "../../src/server-status/read-log.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "logs-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("only the end of a log is read, without colors and empty lines", async () => {
  const logFile = path.join(folder, "app.log");
  assert.deepEqual(await readLog(logFile), { lines: [], changedAt: null });
  writeFileSync(logFile, "\u001b[31mfirst\u001b[0m\n\nsecond\n");
  const log = await readLog(logFile);
  assert.deepEqual(log.lines, ["first", "second"]);
  assert.ok(log.changedAt);
  appendFileSync(logFile, `${"x".repeat(999)}\n`.repeat(500));
  appendFileSync(logFile, "short\n".repeat(300));
  const { lines } = await readLog(logFile);
  assert.equal(lines.length, 200);
  assert.ok(lines.every((line) => line === "short"));
});

test("checks if an app is up are left out of its log, unless they went wrong", async () => {
  const logFile = path.join(folder, "checked.log");
  writeFileSync(logFile, "GET /up 200\nGET /up 500\nGET /something 200\n");
  assert.deepEqual((await readLog(logFile, "/up")).lines, ["GET /up 500", "GET /something 200"]);
});

test("a container's output and errors are put in order, each with one time", () => {
  const output = "2026-12-30T02:00:01.000000000Z started\n2026-12-30T02:00:03.000000000Z GET /up 200\n";
  const errors = "2026-12-30T02:00:02.500000000Z ERROR 2026-12-29T21:00:02 it broke\n";
  assert.deepEqual(mergeContainerOutput(output, errors, "/up"), {
    lines: [`${formatLogTime(new Date("2026-12-30T02:00:01Z"))} started`, "ERROR 2026-12-29T21:00:02 it broke"],
    changedAt: "2026-12-30T02:00:02.500Z",
  });
  assert.deepEqual(mergeContainerOutput("", "", "/up"), { lines: [], changedAt: null });
});

test("only apps on the list have a log", async () => {
  const logFile = path.join(folder, "home.log");
  writeFileSync(logFile, "hello\n");
  const apps = [describeHomeServer(logFile)];
  assert.deepEqual((await readAppLog("home-ai", [], apps))?.lines, ["hello"]);
  assert.equal(await readAppLog("../.env", [], apps), null);
  const missing = { name: "Kitchen", checkUrl: "http://127.0.0.1:1/up", containerName: "home-ai-no-such-container" };
  await assert.rejects(readAppLog("Kitchen", [missing], apps), /log of Kitchen/);
});

test("everything a program prints is in its log too, even why it crashed", () => {
  const logFile = path.join(folder, "server", "home-ai.log");
  const module = path.resolve(import.meta.dirname, "../../src/server-status/keep-log.ts");
  const program = `
    const { keepLog } = await import(${JSON.stringify(module)});
    keepLog(${JSON.stringify(logFile)});
    console.log("\\n\\u001b[32mhello\\u001b[0m");
    console.error("a problem");
    setTimeout(() => { throw new Error("it broke"); });`;
  const run = () => spawnSync(process.execPath, ["--input-type=module", "-e", program], { encoding: "utf8" });
  const { stdout, stderr, status } = run();
  assert.equal(status, 1);
  assert.match(stdout, /hello/);
  assert.match(stderr, /a problem[\s\S]*it broke/);
  const time = String.raw`\d{4}-\d\d-\d\d \d\d:\d\d:\d\d`;
  const saved = new RegExp(`^${time} hello\n${time} a problem\n${time} \\[crash\\] Error: it broke\n`);
  assert.match(readFileSync(logFile, "utf8"), saved);
  assert.equal(statSync(logFile).mode & 0o777, 0o600);

  appendFileSync(logFile, "x".repeat(2 * 1024 * 1024));
  run();
  assert.ok(existsSync(`${logFile}.old`));
  assert.match(readFileSync(logFile, "utf8"), saved);
});
