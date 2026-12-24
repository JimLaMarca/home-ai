import assert from "node:assert/strict";
import { rmSync, statSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, test } from "node:test";
import * as openid from "openid-client";
import { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";
import type { AppEntry } from "../../src/apps.ts";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { UserError } from "../../src/auth/users.ts";
import { INVITE_TTL_MS, LinkStore, PASSWORD_RESET_TTL_MS } from "../../src/people/one-time-links.ts";
import { createHomeHandler } from "../../src/home.ts";
import { loadOidcKeys } from "../../src/oidc/keys.ts";
import { createLoginService } from "../../src/oidc/login-service.ts";
import { makeTestAccounts, PASSWORD } from "../auth/test-accounts.ts";

const SECRET = "a-test-secret-shared-with-the-app";
const RETURN_URL = "https://mac.local:9925/login";
const { folder, users, auth, signIn } = await makeTestAccounts();
const keysFile = path.join(folder, "oidc", "keys.json");

const kitchen: AppEntry = {
  id: "kitchen",
  name: "Kitchen",
  description: "recipes",
  href: "https://mac.local:9925/",
  access: { kind: "signed-in", app: "kitchen" },
  kind: "external",
  app: {
    port: 9925,
    upstreamUrl: "http://127.0.0.1:1",
    loginCookies: [],
    tokenCookie: "",
    login: { secret: SECRET, returnPath: "/login" },
  },
};

let server: http.Server;
let origin = "";
let client: openid.Configuration;

before(async () => {
  await users.add("jim", PASSWORD);
  await users.add("dani", PASSWORD, false, ["kitchen"]);
  await users.add("guest", PASSWORD, false, ["ai"]);
  server = http.createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  const loginService = createLoginService({
    homeOrigin: origin,
    apps: [kitchen],
    auth,
    users,
    keys: loadOidcKeys(keysFile),
  });
  const handler = createHomeHandler({
    auth,
    users,
    calendars: new PersonalCalendars(path.join(folder, "personal-calendars.json")),
    invites: new LinkStore(path.join(folder, "invites.json"), INVITE_TTL_MS),
    passwordResets: new LinkStore(path.join(folder, "password-resets.json"), PASSWORD_RESET_TTL_MS),
    linkOrigin: null,
    apps: [kitchen],
    unavailableApps: new Set(),
    loginService,
    readServerStatus: () => Promise.reject(new Error("not used here")),
    port,
    allowedHosts: new Set(["127.0.0.1"]),
    secure: false,
    caFile: path.join(folder, "ca.crt"),
    webFolder: folder,
  });
  client = await openid.discovery(new URL(`${origin}/oidc`), "kitchen", SECRET, openid.ClientSecretBasic(SECRET), {
    execute: [openid.allowInsecureRequests],
  });
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

/**
 * A pretend browser that keeps its cookies.
 */
class Browser {
  cookies = new Map<string, string>();

  async signIn(username: string): Promise<void> {
    this.cookies.set(SESSION_COOKIE, await auth.startSession(username, PASSWORD));
  }

  /**
   * Opens an address and follows redirects, like a browser would.
   *
   * @returns where it ended up: the login page, or a page outside home
   */
  async open(address: string): Promise<URL> {
    let url = new URL(address);
    for (let step = 0; step < 10; step++) {
      if (url.origin !== origin || url.pathname === "/login") return url;
      const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
      const response = await fetch(url, { redirect: "manual", headers: { cookie } });
      for (const setCookie of response.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(setCookie)!;
        if (value) this.cookies.set(name!, value);
        else this.cookies.delete(name!);
      }
      const location = response.headers.get("location");
      if (!location) throw new Error(`stopped at ${url.pathname} with ${response.status}`);
      url = new URL(location, url);
    }
    throw new Error("too many redirects");
  }
}

/**
 * Starts a login the way an app does.
 */
async function startLogin() {
  const codeVerifier = openid.randomPKCECodeVerifier();
  const state = openid.randomState();
  const nonce = openid.randomNonce();
  const url = openid.buildAuthorizationUrl(client, {
    redirect_uri: RETURN_URL,
    scope: "openid profile email groups",
    code_challenge: await openid.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: "S256",
    state,
    nonce,
  });
  return { url: url.href, checks: { pkceCodeVerifier: codeVerifier, expectedState: state, expectedNonce: nonce } };
}

async function getClaims(browser: Browser) {
  const { url, checks } = await startLogin();
  const tokens = await openid.authorizationCodeGrant(client, await browser.open(url), checks);
  return tokens.claims()!;
}

test("someone signed in at home gets straight in, with the right details", async () => {
  const browser = new Browser();
  await browser.signIn("jim");
  const claims = await getClaims(browser);
  assert.equal(claims.sub, "jim");
  assert.equal(claims.preferred_username, "jim");
  assert.equal(claims.name, "jim");
  assert.equal(claims.email, "jim@home.local");
  assert.equal(claims.email_verified, true);
  assert.deepEqual(claims.groups, ["kitchen", "kitchen-admin"]);
});

test("signed out: the login page comes first, then the login carries on", async () => {
  const browser = new Browser();
  const { url, checks } = await startLogin();
  const loginPage = await browser.open(url);
  const next = loginPage.searchParams.get("next")!;
  assert.match(next, /^\/oidc\/interaction\//);
  await browser.signIn("dani");
  const tokens = await openid.authorizationCodeGrant(client, await browser.open(origin + next), checks);
  assert.deepEqual(tokens.claims()!.groups, ["kitchen"], "not an admin");
});

test("without access to the app, the login is refused", async () => {
  const browser = new Browser();
  await browser.signIn("guest");
  const { url } = await startLogin();
  const result = await browser.open(url);
  assert.equal(result.searchParams.get("error"), "access_denied");
  assert.equal(result.searchParams.get("code"), null);
});

test("two people sharing a browser each get their own account", async () => {
  const browser = new Browser();
  await browser.signIn("jim");
  assert.equal((await getClaims(browser)).sub, "jim");
  await browser.signIn("dani");
  assert.equal((await getClaims(browser)).sub, "dani");
  browser.cookies.delete(SESSION_COOKIE);
  assert.equal(
    (await browser.open((await startLogin()).url)).pathname,
    "/login",
    "signed out at home means signed out here",
  );
});

test("a code can't be used twice, or without the app's secret or the PKCE proof", async () => {
  const browser = new Browser();
  await browser.signIn("jim");
  const { url, checks } = await startLogin();
  const result = await browser.open(url);
  const send = (secret: string, extra: Record<string, string>) =>
    fetch(`${origin}/oidc/token`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`kitchen:${secret}`).toString("base64")}` },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: result.searchParams.get("code")!,
        redirect_uri: RETURN_URL,
        ...extra,
      }),
    });
  assert.equal((await send("wrong", { code_verifier: checks.pkceCodeVerifier })).status, 401);
  assert.equal((await send(SECRET, {})).status, 400);
  const { url: secondUrl, checks: secondChecks } = await startLogin();
  const secondResult = await browser.open(secondUrl);
  await openid.authorizationCodeGrant(client, secondResult, secondChecks);
  await assert.rejects(openid.authorizationCodeGrant(client, secondResult, secondChecks));
});

test("requests without PKCE, or that return somewhere else, are refused", async () => {
  const cookie = await signIn("jim");
  const query = { client_id: "kitchen", response_type: "code", scope: "openid", redirect_uri: RETURN_URL };
  const withoutPkce = await fetch(`${origin}/oidc/auth?${new URLSearchParams(query)}`, {
    redirect: "manual",
    headers: { cookie },
  });
  assert.match(withoutPkce.headers.get("location")!, /error=invalid_request/);
  const elsewhere = await fetch(
    `${origin}/oidc/auth?${new URLSearchParams({ ...query, redirect_uri: "https://evil.com/login" })}`,
    { redirect: "manual", headers: { cookie } },
  );
  assert.equal(elsewhere.headers.get("location"), null);
  assert.equal(elsewhere.status, 400);
  assert.doesNotMatch(await elsewhere.text(), /evil/);
});

test("only the needed addresses exist, and only the token one takes forms", async () => {
  const form = new URLSearchParams({ a: "b" });
  assert.equal((await fetch(`${origin}/oidc/me`, { method: "POST", body: form })).status, 415);
  assert.equal((await fetch(`${origin}/api/login`, { method: "POST", body: form })).status, 415);
  for (const route of ["/oidc/reg", "/oidc/session/end", "/oidc/request", "/oidc/token/introspection", "/oidc/"]) {
    assert.equal((await fetch(origin + route)).status, 404, route);
  }
  assert.equal(
    (
      await fetch(`${origin}/oidc/interaction/made-up`, {
        redirect: "manual",
        headers: { cookie: await signIn("jim") },
      })
    ).headers.get("location"),
    "/",
  );
});

test("the keys are private to this user account, and reused", () => {
  assert.equal(statSync(keysFile).mode & 0o777, 0o600);
  assert.deepEqual(loadOidcKeys(keysFile), loadOidcKeys(keysFile));
  assert.notEqual(loadOidcKeys(path.join(folder, "other.json")).cookieKey, loadOidcKeys(keysFile).cookieKey);
});

test("email addresses: set, shown to apps, removed, never shared", async () => {
  await users.setEmail("jim", "Jim@Example.com");
  const browser = new Browser();
  await browser.signIn("jim");
  assert.equal((await getClaims(browser)).email, "jim@example.com");
  await assert.rejects(users.setEmail("dani", "jim@example.com"), UserError);
  await assert.rejects(users.setEmail("dani", "not an address"), UserError);
  await users.setEmail("jim", undefined);
  assert.equal((await users.get("jim"))!.email, undefined);
});
