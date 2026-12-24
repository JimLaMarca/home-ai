import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { importOldAccounts } from "../../src/auth/import-old-accounts.ts";
import { UserError } from "../../src/auth/users.ts";
import { makeTestAccounts, PASSWORD } from "./test-accounts.ts";

const oldFile = {
  version: 1,
  users: [
    { username: "sam", passwordHash: "scrypt$old", admin: false, createdAt: "2026-02-01T10:00:00.000Z", sessionsValidAfter: 1, apps: ["ai"] },
    { username: "jim", passwordHash: "scrypt$old", admin: true, createdAt: "2026-01-01T10:00:00.000Z", sessionsValidAfter: 1, email: "jim@example.com" },
  ],
  formerUsernames: ["alex"],
};

test("old accounts keep everything but their passwords, and the old file isn't changed", async () => {
  const { folder, accounts, users, auth } = await makeTestAccounts();
  const file = path.join(folder, "users.json");
  await assert.rejects(importOldAccounts(file, accounts), UserError);
  writeFileSync(file, JSON.stringify(oldFile));

  assert.deepEqual(await importOldAccounts(file, accounts), ["sam", "jim"]);
  assert.deepEqual((await users.list()).map(({ id: _id, ...user }) => user), [
    { username: "jim", admin: true, createdAt: "2026-01-01T10:00:00.000Z", email: "jim@example.com" },
    { username: "sam", admin: false, createdAt: "2026-02-01T10:00:00.000Z", apps: ["ai"] },
  ]);
  assert.match((await users.getInvitedNameProblem("alex"))!, /is taken/);
  assert.equal(readFileSync(file, "utf8"), JSON.stringify(oldFile));

  assert.equal((await auth.login("ip", "jim", "scrypt$old")).ok, false);
  await users.setPassword("jim", PASSWORD);
  assert.deepEqual(await importOldAccounts(file, accounts), [], "running it again changes nothing");
  assert.equal((await auth.login("ip2", "jim", PASSWORD)).ok, true);
});
