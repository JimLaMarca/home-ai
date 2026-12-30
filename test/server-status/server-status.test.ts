import assert from "node:assert/strict";
import { test } from "node:test";
import { describeStatus } from "../../apps/ai/tools/check-server.ts";
import type { ServerStatus } from "../../src/http/protocol.ts";
import { findProblems } from "../../src/server-status/find-problems.ts";
import { describeBackups, formatUptime } from "../../src/server-status/format.ts";
import { parseAppUsage, parseBattery, parseMemory } from "../../src/server-status/mac-readings.ts";
import { shareReadings } from "../../src/server-status/read-status.ts";
import { getOllamaMemory, parseDockerMemory, readContainerApp, readOllama } from "../../src/server-status/services.ts";

const GB = 1024 ** 3;
const healthy: ServerStatus = {
  checkedAt: "2026-12-21T17:00:00.000Z",
  homeUptimeSec: 7200,
  macUptimeSec: 90_000,
  problems: [],
  cpu: { busyPercent: 20, load15MinPercent: 31, cores: 10 },
  memory: { usedBytes: 12 * GB, totalBytes: 32 * GB, pressure: "normal", swapUsedBytes: 0 },
  disk: { freeBytes: 417e9, totalBytes: 994e9 },
  battery: { percent: 100, pluggedIn: true },
  services: [{ name: "Ollama", running: true, memoryBytes: 16 * GB }],
  backups: [],
  loadedModels: ["gemma"],
  topByMemory: [{ name: "Google Chrome", memoryBytes: 5 * GB, cpuPercent: 6.3 }],
  topByCpu: [],
};

test("memory is what Activity Monitor calls used, and files kept in memory don't count", () => {
  const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    87933.
Pages active:                                 833134.
Pages wired down:                             180580.
Pages purgeable:                               16673.
File-backed pages:                           1149907.
Anonymous pages:                              507453.
Pages stored in compressor:                   692798.
Pages occupied by compressor:                 108787.
`;
  const memory = parseMemory(vmStat, "2\n", "total = 5120.00M  used = 3587.50M  free = 1532.50M  (encrypted)", 32 * GB);
  assert.equal(memory.usedBytes, (507453 - 16673 + 180580 + 108787) * 16384);
  assert.equal(memory.pressure, "high");
  assert.equal(memory.swapUsedBytes, 3587.5 * 1024 * 1024);
  assert.throws(() => parseMemory("something else", "1", "", 32 * GB), /Can't read/);
});

test("battery: plugged in, not plugged in, and none at all", () => {
  const report = (source: string, percent: number) =>
    `Now drawing from '${source}'\n -InternalBattery-0 (id=22741091)\t${percent}%; discharging; 3:10 remaining present: true\n`;
  assert.deepEqual(parseBattery(report("AC Power", 100)), { percent: 100, pluggedIn: true });
  assert.deepEqual(parseBattery(report("Battery Power", 7)), { percent: 7, pluggedIn: false });
  assert.equal(parseBattery("Now drawing from 'AC Power'\n"), null);
});

test("an app's processes are counted together, by name only", () => {
  const usage = parseAppUsage(
    [
      "  1000  50.0 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "  2000  25.0 /Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper",
      "   500   0.0 /usr/libexec/secret-folder/thing",
    ].join("\n"),
    10,
  );
  assert.deepEqual(usage, [
    { name: "Google Chrome", memoryBytes: 3000 * 1024, cpuPercent: 7.5 },
    { name: "thing", memoryBytes: 500 * 1024, cpuPercent: 0 },
  ]);
});

test("services that are off are reported, not thrown", async () => {
  assert.deepEqual(await readOllama("http://127.0.0.1:1"), {
    service: { name: "Ollama", running: false, memoryBytes: null },
    loadedModels: [],
  });
  const kitchen = { name: "Kitchen", checkUrl: "http://127.0.0.1:1/", containerName: "home-ai-no-such-container" };
  assert.deepEqual(await readContainerApp(kitchen), {
    name: "Kitchen",
    running: false,
    memoryBytes: null,
    hasLog: true,
  });
  assert.equal(parseDockerMemory("343.5MiB / 1000MiB"), 343.5 * 1024 ** 2);
  assert.equal(parseDockerMemory(""), null);
  const programs = parseAppUsage(
    "17830752 9.0 /Applications/Ollama.app/Contents/Resources/llama-server\n39952 0.0 /Applications/Ollama.app/Contents/Resources/ollama",
    10,
  );
  assert.equal(getOllamaMemory(programs), (17830752 + 39952) * 1024);
  assert.equal(getOllamaMemory([]), null);
});

test("problems are only what needs attention", () => {
  assert.deepEqual(findProblems(healthy), []);
  assert.deepEqual(
    findProblems({ ...healthy, memory: null, disk: null, battery: null }),
    [],
    "a missing reading isn't a problem",
  );
  const manyTinyTasks = { ...healthy.cpu, busyPercent: 25, load15MinPercent: 140 };
  assert.deepEqual(findProblems({ ...healthy, cpu: manyTinyTasks }), [], "a long line doesn't mean it's busy");
  const problems = findProblems({
    ...healthy,
    cpu: { ...healthy.cpu, busyPercent: 95, load15MinPercent: 140 },
    memory: { ...healthy.memory!, pressure: "critical" },
    disk: { freeBytes: 9e9, totalBytes: 994e9 },
    battery: { percent: 12, pluggedIn: false },
    services: [{ name: "Kitchen", running: false, memoryBytes: null }],
    backups: [
      { name: "the drive", savedAt: null, isUnchanged: false, problem: "The drive isn't plugged in." },
      { name: "the cloud folder", savedAt: null, isUnchanged: false, problem: null },
    ],
  });
  assert.equal(problems.length, 6);
  assert.match(
    problems.map((problem) => problem.message).join("\n"),
    /Kitchen isn't running[\s\S]*nearly full[\s\S]*15 minutes[\s\S]*9 GB left[\s\S]*battery, at 12%\. Plug it in soon[\s\S]*backup to the drive isn't working\. The drive isn't plugged in/,
  );
});

test("the AI gets words and rounded sizes, not bytes", () => {
  const described = JSON.stringify(describeStatus(healthy));
  assert.match(described, /"problems":"none"/);
  assert.match(described, /12\.0 GB of 32\.0 GB used/);
  assert.match(described, /417 GB free of 994 GB/);
  assert.match(described, /biggestAiModelItCanRun":"about 21\.3 GB/);
  assert.match(described, /"homeAiUpFor":"2 hours","macUpFor":"1 day"/);
  assert.doesNotMatch(described, /\d{7}/);
  assert.equal(formatUptime(90_000), "1 day");
  assert.equal(formatUptime(7200), "2 hours");
  const backups = [
    { name: "the drive", savedAt: "2026-12-21T12:00:00.000Z", isUnchanged: true, problem: null },
    { name: "the cloud folder", savedAt: null, isUnchanged: false, problem: null },
    { name: "an unplugged drive", savedAt: null, isUnchanged: false, problem: "The drive isn't plugged in." },
  ];
  assert.deepEqual(describeBackups(backups, Date.parse("2026-12-21T17:00:00.000Z")), [
    "backed up to the drive 5 hours ago, nothing new since",
    "not backed up to the cloud folder yet",
  ]);
});

test("people asking at the same time share one check, and a failed one isn't kept", async () => {
  let checks = 0;
  const readStatus = shareReadings(async () => {
    checks++;
    if (checks === 1) throw new Error("no luck");
    return healthy;
  });
  await assert.rejects(Promise.all([readStatus(), readStatus()]), /no luck/);
  assert.equal(checks, 1);
  assert.deepEqual(await Promise.all([readStatus(), readStatus()]), [healthy, healthy]);
  await readStatus();
  assert.equal(checks, 2);
});
