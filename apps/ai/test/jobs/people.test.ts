import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { openAccountDatabase } from "../../../../src/auth/account-database.ts";
import { UserStore } from "../../../../src/auth/users.ts";
import { createPeopleLister, parsePeopleSetting } from "../../jobs/people.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-people-"));
after(() => rmSync(folder, { recursive: true, force: true }));

test("phone numbers are read the way people write them, and a wrong one is never shown", () => {
  const setting = "Jim=(207) 555-0123, Dani=+44 20 7946 0958,Kid=kid@example.com";
  assert.deepEqual(
    parsePeopleSetting(setting).map((person) => person.address),
    ["+12075550123", "+442079460958", "kid@example.com"],
  );
  assert.deepEqual(parsePeopleSetting(""), []);
  for (const wrong of ["Jim=867-5309", "2075550123", "Jim="])
    assert.throws(
      () => parsePeopleSetting(wrong),
      (error: Error) => !error.message.includes("5309"),
      wrong,
    );
});

test("jobs text accounts with a number, and the setting adds people without one", async () => {
  const users = new UserStore(await openAccountDatabase(folder));
  await users.add("jim", "a long password");
  await users.add("dani", "a long password");
  const listPeople = createPeopleLister(users, "Jim=207-555-0199, Grandma=207-555-0125");
  const grandma = { name: "Grandma", address: "+12075550125", username: null };
  assert.deepEqual(await listPeople(), [{ name: "Jim", address: "+12075550199", username: null }, grandma]);

  await users.setTextAddress("jim", "207-555-0123");
  assert.deepEqual(await listPeople(), [{ name: "Jim", address: "+12075550123", username: "jim" }, grandma]);
  await assert.rejects(users.setTextAddress("dani", "867-5309"), /isn't a phone number/);
  await users.setTextAddress("jim", "");
  assert.equal((await users.get("jim"))!.textAddress, undefined);
});
