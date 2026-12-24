import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { openAccountDatabase } from "../src/auth/account-database.ts";
import { UserStore } from "../src/auth/users.ts";
import { openPasswordResets } from "../src/people/one-time-links.ts";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "home-ai-user-command-"));
after(() => rmSync(dataDir, { recursive: true, force: true }));

function runUserCommand(...args: string[]) {
  const script = path.join(import.meta.dirname, "../scripts/user.ts");
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME_AI_DATA: dataDir },
  });
}

test("npm run user changes accounts, and refuses what doesn't exist", async () => {
  const users = new UserStore(await openAccountDatabase(dataDir));
  await users.add("sam", "a password for this test");
  await users.add("kim", "a password for this test");

  assert.equal(runUserCommand("apps", "kim", "ai").status, 0);
  assert.match(runUserCommand("list").stdout, /^sam +admin .*every app\nkim .*  ai$/m);

  const wrongApp = runUserCommand("apps", "kim", "ai,typo");
  assert.equal(wrongApp.status, 1);
  assert.match(wrongApp.stderr, /No app called "typo"/);

  const { stdout: link } = runUserCommand("link", "kim");
  const token = /reset-password#(\S+)/.exec(link)?.[1];
  const saved = openPasswordResets(path.join(dataDir, "password-resets.json")).find(token!);
  assert.deepEqual([saved?.username, saved?.createdBy], ["kim", "sam"], "links are always from an admin");
  assert.equal(runUserCommand("link", "nobody").status, 1);

  assert.equal(runUserCommand("remove", "kim").status, 0);
  assert.doesNotMatch(runUserCommand("list").stdout, /kim/);
  assert.equal(runUserCommand("nonsense").status, 1);
});
