import assert from "node:assert/strict";
import { test } from "node:test";
import { Auth, readCookie, SESSION_COOKIE, sessionCookie } from "../../src/web/auth.ts";

const PASSWORD = "correct horse battery staple";
const cookieFor = (token: string) => `other=1; ${SESSION_COOKIE}=${token}`;

test("with no password, login is off and everyone is let in", () => {
  const auth = new Auth(undefined);
  assert.equal(auth.required, false);
  assert.equal(auth.isAuthenticated(undefined), true);
  assert.equal(auth.attemptLogin("1.2.3.4", "anything").ok, false);
});

test("the right password gives a session that the cookie unlocks", () => {
  const auth = new Auth(PASSWORD);
  assert.equal(auth.isAuthenticated(undefined), false);
  const result = auth.attemptLogin("1.2.3.4", PASSWORD);
  assert.ok(result.ok);
  assert.equal(auth.isAuthenticated(cookieFor(result.token)), true);
  assert.equal(auth.isAuthenticated(cookieFor("made-up-token")), false);
});

test("wrong passwords are refused, then rate limited per IP", () => {
  let now = 1_000_000;
  const auth = new Auth(PASSWORD, () => now);
  for (let i = 0; i < 5; i++) {
    const r = auth.attemptLogin("1.2.3.4", "guess" + i);
    assert.ok(!r.ok && r.status === 401);
  }
  const blocked = auth.attemptLogin("1.2.3.4", PASSWORD); // even the right one, while blocked
  assert.ok(!blocked.ok && blocked.status === 429 && blocked.retryAfterSec === 900);

  assert.ok(auth.attemptLogin("5.6.7.8", PASSWORD).ok); // other IPs are unaffected

  now += 15 * 60_000 + 1; // the window passes
  assert.ok(auth.attemptLogin("1.2.3.4", PASSWORD).ok);
});

test("logout ends the session", () => {
  const auth = new Auth(PASSWORD);
  const r = auth.attemptLogin("1.2.3.4", PASSWORD);
  assert.ok(r.ok);
  auth.logout(cookieFor(r.token));
  assert.equal(auth.isAuthenticated(cookieFor(r.token)), false);
});

test("sessions expire after 30 days", () => {
  let now = 0;
  const auth = new Auth(PASSWORD, () => now);
  const r = auth.attemptLogin("1.2.3.4", PASSWORD);
  assert.ok(r.ok);
  now += 29 * 86_400_000;
  assert.equal(auth.isAuthenticated(cookieFor(r.token)), true);
  now += 2 * 86_400_000;
  assert.equal(auth.isAuthenticated(cookieFor(r.token)), false);
});

test("the cookie is HttpOnly and SameSite=Strict", () => {
  const cookie = sessionCookie("abc");
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal(readCookie("a=1; home_ai_session=abc; b=2", SESSION_COOKIE), "abc");
  assert.equal(readCookie("a=1", SESSION_COOKIE), undefined);
});
