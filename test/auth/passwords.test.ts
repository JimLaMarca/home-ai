import assert from "node:assert/strict";
import { test } from "node:test";
import { getPasswordProblem } from "../../src/auth/account-rules.ts";
import { hashPassword, verifyPassword } from "../../src/auth/passwords.ts";

test("a hash verifies its own password and nothing else", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.ok(!hash.includes("correct horse"));
  assert.equal(await verifyPassword("correct horse battery", hash), true);
  assert.equal(await verifyPassword("correct horse batterY", hash), false);
});

test("the same password hashes differently each time (random salt)", async () => {
  assert.notEqual(await hashPassword("same password"), await hashPassword("same password"));
});

test("malformed stored hashes never verify", async () => {
  assert.equal(await verifyPassword("x", "plaintext"), false);
  assert.equal(await verifyPassword("x", ""), false);
});

test("weak passwords are refused", () => {
  assert.match(getPasswordProblem("short")!, /at least 10/);
  assert.match(getPasswordProblem("aaaaaaaaaaaa")!, /repeated/);
  assert.equal(getPasswordProblem("a fine long passphrase"), null);
});
