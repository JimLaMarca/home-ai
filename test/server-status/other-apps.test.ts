import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import { listBackupProgram, parseOtherApps, readOtherApp } from "../../src/server-status/other-apps.ts";

// A short path, since the address of a socket file can't be long.
const folder = mkdtempSync("/tmp/other-apps-");
after(() => rmSync(folder, { recursive: true, force: true }));

test("other apps are read from the settings", () => {
  const apps = parseOtherApps(" My App | 4000 | /logs/my-app.log ; Second|4001|/logs/second.log; ");
  assert.deepEqual(
    apps.map(({ name, logFile }) => [name, logFile]),
    [
      ["My App", "/logs/my-app.log"],
      ["Second", "/logs/second.log"],
    ],
  );
  assert.deepEqual(parseOtherApps(""), []);
  for (const wrong of ["My App", "My App | 4000", "My App | port | /a.log", "My App | 4000 | a.log", "| 4000 | /a.log"])
    assert.throws(() => parseOtherApps(wrong), /HOME_AI_OTHER_APPS has to look like/);
});

test("an app is running when something answers on its port", async () => {
  const server = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const [app] = parseOtherApps(`My App | ${(server.address() as AddressInfo).port} | /logs/my-app.log`);
  assert.deepEqual(await readOtherApp(app!), { name: "My App", running: true, memoryBytes: null, hasLog: true });
  await new Promise((resolve) => server.close(resolve));
  assert.equal((await readOtherApp(app!)).running, false);
});

test("the backup program is there when backups are on", async () => {
  assert.deepEqual(listBackupProgram(""), []);
  mkdirSync(path.join(folder, "data"));
  const [program] = listBackupProgram(folder);
  assert.equal((await readOtherApp(program!)).running, false);
  const server = net.createServer().listen(path.join(folder, "data", "backups.sock"));
  await new Promise((resolve) => server.once("listening", resolve));
  assert.equal((await readOtherApp(program!)).running, true);
  await new Promise((resolve) => server.close(resolve));
});
