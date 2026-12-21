import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Auth, readCookie, SESSION_COOKIE, buildSessionCookie } from "../../src/auth/auth.ts";
import { SESSION_TTL_MS, SessionStore } from "../../src/auth/sessions.ts";
import { UserError, UserStore } from "../../src/auth/users.ts";

const PW = "a long test passphrase";

/**
 * A fresh users/sessions setup in a temp folder, with a controllable clock.
 */
function setup(alwaysRequired = false) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "home-ai-auth-"));
  const clock = { now: 1_000_000 };
  const now = () => clock.now;
  const users = new UserStore(path.join(dir, "users.json"), now);
  const sessionsFile = path.join(dir, "sessions.json");
  const sessions = new SessionStore(sessionsFile, now);
  const auth = new Auth({ users, sessions, alwaysRequired, now });
  const cookie = (token: string) => `${SESSION_COOKIE}=${token}`;
  return { dir, clock, users, sessions, sessionsFile, auth, cookie };
}

test("login is off with no accounts on a local-only server, on once an account exists", async () => {
  const { auth, users } = setup();
  assert.deepEqual(await auth.identify(undefined), { required: false, user: null, admin: true, apps: null });
  await users.add("jim", PW);
  assert.deepEqual(await auth.identify(undefined), { required: true, user: null, admin: false, apps: [] });
});

test("a network server always requires login, even with no accounts", async () => {
  const { auth } = setup(true);
  assert.equal((await auth.identify(undefined)).required, true);
});

test("the first account is an admin; later ones aren't unless asked", async () => {
  const { users } = setup();
  assert.equal((await users.add("jim", PW)).admin, true);
  assert.equal((await users.add("sam", PW)).admin, false);
  assert.equal((await users.add("alex", PW, true)).admin, true);
});

test("usernames are normalized and validated; duplicates refused", async () => {
  const { users } = setup();
  await users.add("  Jim ", PW);
  assert.ok(await users.get("JIM"));
  await assert.rejects(users.add("jim", PW), UserError);
  await assert.rejects(users.add("../etc", PW), UserError);
  await assert.rejects(users.add("sam", "short"), UserError);
});

test("users.json holds hashes, not passwords, and only the owner can read it", async () => {
  const { users } = setup();
  await users.add("jim", PW);
  const text = readFileSync(users.file, "utf8");
  assert.ok(!text.includes(PW));
  assert.equal(statSync(users.file).mode & 0o777, 0o600);
});

test("right password signs in; wrong password and unknown user get the same answer", async () => {
  const { auth, users, cookie } = setup();
  await users.add("jim", PW, true);
  const wrong = await auth.login("1.1.1.1", "jim", "nope nope nope");
  const unknown = await auth.login("1.1.1.2", "nobody", PW);
  assert.deepEqual(wrong, unknown); // same status and message: no hint which usernames exist
  assert.equal(wrong.ok, false);

  const ok = await auth.login("1.1.1.3", "JIM", PW);
  assert.ok(ok.ok);
  assert.deepEqual(await auth.identify(cookie(ok.token)), { required: true, user: "jim", admin: true, apps: null });
});

test("sessions survive a restart, and the file stores only token hashes", async () => {
  const { auth, users, sessionsFile, clock, cookie } = setup();
  await users.add("jim", PW);
  const r = await auth.login("ip", "jim", PW);
  assert.ok(r.ok);
  assert.ok(!readFileSync(sessionsFile, "utf8").includes(r.token));

  const restarted = new Auth({ users, sessions: new SessionStore(sessionsFile, () => clock.now), alwaysRequired: false, now: () => clock.now });
  assert.equal((await restarted.identify(cookie(r.token))).user, "jim");
});

test("sessions expire after 30 days", async () => {
  const { auth, users, clock, cookie } = setup();
  await users.add("jim", PW);
  const r = await auth.login("ip", "jim", PW);
  assert.ok(r.ok);
  clock.now += SESSION_TTL_MS + 1;
  assert.equal((await auth.identify(cookie(r.token))).user, null);
});

test("logout ends one session; sign-out-everywhere and password changes end them all", async () => {
  const { auth, users, clock, cookie } = setup();
  await users.add("jim", PW);
  const phone = await auth.login("ip1", "jim", PW);
  const laptop = await auth.login("ip2", "jim", PW);
  assert.ok(phone.ok && laptop.ok);

  auth.logout(cookie(phone.token));
  assert.equal((await auth.identify(cookie(phone.token))).user, null);
  assert.equal((await auth.identify(cookie(laptop.token))).user, "jim");

  clock.now += 1;
  await users.setPassword("jim", "another long passphrase"); // e.g. from `npm run user -- passwd`
  assert.equal((await auth.identify(cookie(laptop.token))).user, null);

  clock.now += 1;
  const again = await auth.login("ip3", "jim", "another long passphrase");
  assert.ok(again.ok);
  clock.now += 1;
  await auth.logoutEverywhere("jim");
  assert.equal((await auth.identify(cookie(again.token))).user, null);
});

test("a removed user's sessions stop working", async () => {
  const { auth, users, cookie } = setup();
  await users.add("jim", PW);
  await users.add("sam", PW);
  const r = await auth.login("ip", "sam", PW);
  assert.ok(r.ok);
  await users.remove("sam");
  assert.equal((await auth.identify(cookie(r.token))).user, null);
});

test("5 wrong tries lock out that IP, and that username from any IP", async () => {
  const { auth, users } = setup();
  await users.add("jim", PW);
  await users.add("sam", PW);
  for (let i = 0; i < 5; i++) assert.equal((await auth.login("9.9.9.9", "jim", "wrong password!")).ok, false);

  const sameIp = await auth.login("9.9.9.9", "sam", PW);
  assert.equal(!sameIp.ok && sameIp.status, 429);
  const sameUser = await auth.login("8.8.8.8", "jim", PW);
  assert.equal(!sameUser.ok && sameUser.status, 429);
  assert.equal((await auth.login("8.8.8.8", "sam", PW)).ok, true);
});

test("the lockout lifts after 15 minutes", async () => {
  const { auth, users, clock } = setup();
  await users.add("jim", PW);
  for (let i = 0; i < 5; i++) await auth.login("ip", "jim", "wrong password!");
  clock.now += 15 * 60_000 + 1;
  assert.equal((await auth.login("ip", "jim", PW)).ok, true);
});

test("cookies: HttpOnly and SameSite always, Secure over HTTPS", () => {
  const plain = buildSessionCookie("tok", false, 60);
  assert.match(plain, /HttpOnly/);
  assert.match(plain, /SameSite=Strict/);
  assert.doesNotMatch(plain, /Secure/);
  assert.match(buildSessionCookie("tok", true, 60), /; Secure$/);
  assert.equal(readCookie(`a=1; ${SESSION_COOKIE}=xyz; b=2`, SESSION_COOKIE), "xyz");
  assert.equal(readCookie(undefined, SESSION_COOKIE), undefined);
});
