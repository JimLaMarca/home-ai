import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { mock, test } from "node:test";
import { openAccountDatabase } from "../../src/auth/account-database.ts";
import { getPasswordProblem } from "../../src/auth/account-rules.ts";
import { Auth } from "../../src/auth/auth.ts";
import {
  buildSessionCookies,
  findCookieDomainProblem,
  readCookie,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from "../../src/auth/session-cookie.ts";
import { SignInLimits } from "../../src/auth/sign-in-limits.ts";
import { UserError, UserStore } from "../../src/auth/users.ts";
import { makeTestAccounts, PASSWORD as PW } from "./test-accounts.ts";

/**
 * Fresh accounts for one test. Login is only required once someone has an account.
 */
const setup = (alwaysRequired = false) => makeTestAccounts({ alwaysRequired });
const cookie = (token: string) => `${SESSION_COOKIE}=${token}`;

/**
 * Runs part of a test at a later time.
 */
async function runLater(laterMs: number, run: () => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ["Date"], now: Date.now() + laterMs });
  try {
    await run();
  } finally {
    mock.timers.reset();
  }
}

test("login is off with no accounts on a local-only server, on once an account exists", async () => {
  const { auth, users } = await setup();
  assert.deepEqual(await auth.identify(undefined), { required: false, user: null, admin: true, apps: null });
  await users.add("jim", PW);
  assert.deepEqual(await auth.identify(undefined), { required: true, user: null, admin: false, apps: [] });
});

test("a network server always requires login, even with no accounts", async () => {
  const { auth } = await setup(true);
  assert.equal((await auth.identify(undefined)).required, true);
});

test("the first account is an admin; later ones aren't unless asked", async () => {
  const { users } = await setup();
  assert.equal((await users.add("jim", PW)).admin, true);
  assert.equal((await users.add("sam", PW)).admin, false);
  assert.equal((await users.add("alex", PW, true)).admin, true);
});

test("usernames are normalized and validated; duplicates refused", async () => {
  const { users } = await setup();
  await users.add("  Jim ", PW);
  assert.ok(await users.get("JIM"));
  await assert.rejects(users.add("jim", PW), UserError);
  await assert.rejects(users.add("../etc", PW), UserError);
  await assert.rejects(users.add("sam", "short"), UserError);
});

test("passwords are stored as hashes, and only the owner can read the files", async () => {
  const { folder, users, auth } = await setup();
  await users.add("jim", PW);
  const token = await auth.startSession("jim", PW);
  const database = readFileSync(path.join(folder, "auth.db"), "latin1");
  assert.ok(!database.includes(PW));
  assert.ok(!database.includes(decodeURIComponent(token)), "the signed cookie isn't in there either");
  for (const file of ["auth.db", "auth.key"]) assert.equal(statSync(path.join(folder, file)).mode & 0o777, 0o600, file);
});

test("right password signs in; wrong password and unknown user get the same answer", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW, true);
  const wrong = await auth.login("1.1.1.1", "jim", "nope nope nope");
  const unknown = await auth.login("1.1.1.2", "nobody", PW);
  assert.deepEqual(wrong, unknown); // same status and message: no hint which usernames exist
  assert.equal(wrong.ok, false);

  const ok = await auth.login("1.1.1.3", "JIM", PW);
  assert.ok(ok.ok);
  assert.deepEqual(await auth.identify(cookie(ok.token)), { required: true, user: "jim", admin: true, apps: null });
});

test("accounts and sign-ins survive a restart", async () => {
  const { auth, users, folder } = await setup();
  await users.add("jim", PW, true, ["ai"]);
  const signedIn = await auth.login("ip", "jim", PW);
  assert.ok(signedIn.ok);

  const accounts = await openAccountDatabase(folder);
  const restarted = new Auth({ accounts, users: new UserStore(accounts), alwaysRequired: false });
  assert.deepEqual(await restarted.identify(cookie(signedIn.token)), {
    required: true,
    user: "jim",
    admin: true,
    apps: ["ai"],
  });
});

test("a changed, unsigned or nonsense cookie doesn't sign anyone in", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  const token = await auth.startSession("jim", PW);
  const unsigned = decodeURIComponent(token).split(".")[0]!; // what someone could find in the database
  for (const value of [unsigned, `${unsigned}.AAAA`, `x${token}`, "%", "a.b", "\u00e9"]) {
    assert.equal((await auth.identify(cookie(value))).user, null, value);
  }
  assert.equal((await auth.identify(cookie(token))).user, "jim");
});

test("sessions expire after 30 days, even when they're used", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  const token = await auth.startSession("jim", PW);
  await runLater(SESSION_TTL_MS - 60_000, async () => assert.equal((await auth.identify(cookie(token))).user, "jim"));
  await runLater(SESSION_TTL_MS + 60_000, async () => assert.equal((await auth.identify(cookie(token))).user, null));
});

test("logout ends one session; sign-out-everywhere and password changes end them all", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  const phone = await auth.login("ip1", "jim", PW);
  const laptop = await auth.login("ip2", "jim", PW);
  assert.ok(phone.ok && laptop.ok);

  await auth.logout(cookie(phone.token));
  assert.equal((await auth.identify(cookie(phone.token))).user, null);
  assert.equal((await auth.identify(cookie(laptop.token))).user, "jim");

  await users.setPassword("jim", "another long passphrase"); // e.g. from `npm run user -- passwd`
  assert.equal((await auth.identify(cookie(laptop.token))).user, null);

  const again = await auth.login("ip3", "jim", "another long passphrase");
  assert.ok(again.ok);
  await auth.logoutEverywhere("jim");
  assert.equal((await auth.identify(cookie(again.token))).user, null);
});

test("a removed user's sessions stop working", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  await users.add("sam", PW);
  const r = await auth.login("ip", "sam", PW);
  assert.ok(r.ok);
  await users.remove("sam");
  assert.equal((await auth.identify(cookie(r.token))).user, null);
});

test("5 wrong tries lock out that person on that address, and nobody else", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  await users.add("sam", PW);
  for (let attempt = 0; attempt < 5; attempt++) await auth.login("9.9.9.9", "jim", "wrong password!");
  const locked = await auth.login("9.9.9.9", "jim", PW);
  assert.equal(!locked.ok && locked.status, 429);
  assert.equal((await auth.login("8.8.8.8", "jim", PW)).ok, true, "a stranger can't lock jim out elsewhere");
  assert.equal((await auth.login("9.9.9.9", "sam", PW)).ok, true, "someone else behind that address");
});

test("one address can't go through many accounts, and many addresses can't gang up on one", async () => {
  const limits = new SignInLimits();
  const countAllowed = async (tries: [string, string][]) => {
    let allowed = 0;
    for (const [address, username] of tries) if ((await limits.countTry(address, username)) === null) allowed++;
    return allowed;
  };
  const numbers = Array.from({ length: 150 }, (_, index) => String(index));
  assert.equal(await countAllowed(numbers.map((number) => ["1.1.1.1", `person${number}`])), 30);
  assert.equal(await countAllowed(numbers.map((number) => [`10.0.0.${number}`, "jim"])), 100);
});

test("the lockout lifts after 15 minutes", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  for (let attempt = 0; attempt < 5; attempt++) await auth.login("ip", "jim", "wrong password!");
  assert.equal((await auth.login("ip", "jim", PW)).ok, false);
  await runLater(15 * 60_000 + 1000, async () => assert.equal((await auth.login("ip", "jim", PW)).ok, true));
});

test("sending many guesses at once doesn't get around the lockout", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  const replies = await Promise.all(Array.from({ length: 12 }, () => auth.login("ip", "jim", "wrong password!")));
  assert.equal(replies.filter((reply) => !reply.ok && reply.status === 401).length, 5);
});

test("a username that doesn't exist takes as long as a wrong password", async () => {
  const { auth, users } = await setup();
  await users.add("jim", PW);
  const time = async (username: string) => {
    const startedAt = performance.now();
    await auth.login(username, username, "wrong password!");
    return performance.now() - startedAt;
  };
  await time("jim"); // the first one is slower
  const [known, unknown] = [await time("jim"), await time("nobody")];
  assert.ok(unknown > known / 3, `${unknown} ms against ${known} ms`);
});

test("someone removed by accident can be added again, but an invite can't take the name", async () => {
  const { users } = await setup();
  await users.add("jim", PW);
  const first = await users.add("sam", PW);
  await users.remove("sam");
  await assert.rejects(users.addInvited("sam", PW, []), /is taken/);
  const second = await users.add("sam", PW);
  assert.notEqual(second.id, first.id);
  await users.remove("sam"); // a second time, with the name already remembered
});

test("the list has everyone, even past 100 accounts", async () => {
  const { users, accounts } = await setup();
  await users.add("jim", PW);
  const { internalAdapter } = await accounts.$context;
  for (let index = 0; index < 120; index++) {
    await internalAdapter.createUser(
      { username: `p${index}`, name: "p", email: `p${index}@home.local`, admin: false },
      { method: "admin" },
    );
  }
  assert.equal((await users.list()).length, 121);
});

test("weak and oversized passwords are refused", () => {
  assert.match(getPasswordProblem("short")!, /at least 10/);
  assert.match(getPasswordProblem("aaaaaaaaaaaa")!, /repeated/);
  assert.match(getPasswordProblem("ab".repeat(65))!, /at most 128/);
  assert.equal(getPasswordProblem("a fine long passphrase"), null);
});

test("cookies: HttpOnly and SameSite always, Secure over HTTPS", () => {
  const [plain] = buildSessionCookies("tok", { secure: false }) as [string];
  assert.match(plain, /HttpOnly/);
  assert.match(plain, /SameSite=Strict/);
  assert.doesNotMatch(plain, /Secure/);
  assert.match(buildSessionCookies("tok", { secure: true })[0]!, /; Secure$/);
  assert.equal(readCookie(`a=1; ${SESSION_COOKIE}=xyz; b=2`, SESSION_COOKIE), "xyz");
  assert.equal(readCookie(undefined, SESSION_COOKIE), undefined);
});

test("a login cookie for a whole domain also clears the one from before", () => {
  const [old, shared] = buildSessionCookies("tok", { secure: true, cookieDomain: "example.com" }) as [string, string];
  assert.match(old, /^home_ai_session=;.*Max-Age=0/);
  assert.doesNotMatch(old, /Domain/);
  assert.match(shared, /^home_ai_session=tok;.*Domain=example\.com/);
});

test("apps with names of their own need a cookie domain that covers them", () => {
  const names = ["home.example.com", "kitchen.example.com"];
  assert.equal(findCookieDomainProblem(["mac.local", "mac.local"], ""), null);
  assert.match(findCookieDomainProblem(names, "")!, /Set HOME_AI_COOKIE_DOMAIN/);
  assert.equal(findCookieDomainProblem(names, "example.com"), null);
  assert.match(findCookieDomainProblem([...names, "badexample.com"], "example.com")!, /badexample\.com isn't on it/);
});
