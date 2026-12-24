import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { AppEntry } from "../src/apps.ts";
import { Auth, SESSION_COOKIE } from "../src/auth/auth.ts";
import { SessionStore } from "../src/auth/sessions.ts";
import { UserStore } from "../src/auth/users.ts";
import { InviteStore } from "../src/people/invites.ts";
import { createHomeHandler } from "../src/home.ts";
import { sendJson } from "../src/http/json.ts";
import type { Me, ServerStatus } from "../src/http/protocol.ts";

const PASSWORD = "a long test passphrase";
const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-home-"));
const users = new UserStore(path.join(folder, "users.json"));
const sessions = new SessionStore(path.join(folder, "sessions.json"));
const auth = new Auth({ users, sessions, alwaysRequired: true });

/**
 * A pretend app that answers with the path it was given and who asked.
 */
function makeApp(id: string): AppEntry {
  return {
    id,
    name: id.toUpperCase(),
    description: `the ${id} app`,
    href: `/${id}/`,
    access: { kind: "signed-in", app: id },
    kind: "mounted",
    app: {
      start: async () => {},
      stop: async () => {},
      describe: () => id,
      handleRequest: async ({ response, path: appPath, requester }) => sendJson(response, 200, { app: id, path: appPath, user: requester.user }),
    },
  };
}

const kitchen: AppEntry = {
  id: "kitchen",
  name: "Kitchen",
  description: "recipes",
  href: "https://mac.local:9925/",
  access: { kind: "signed-in", app: "kitchen" },
  kind: "external",
  app: { port: 9925, upstreamUrl: "http://127.0.0.1:1", loginCookies: [], tokenCookie: "" },
};

let server: http.Server;
let origin = "";
const cookies: Record<string, string> = {};

before(async () => {
  mkdirSync(path.join(folder, "web"));
  writeFileSync(path.join(folder, "web", "index.html"), "home page");
  await users.add("everything", PASSWORD);
  await users.add("onlyai", PASSWORD, false, ["ai"]);
  await users.add("nothing", PASSWORD, false, []);
  await users.add("boss", PASSWORD, true);
  for (const { username } of await users.list()) cookies[username] = `${SESSION_COOKIE}=${sessions.create(username)}`;

  server = http.createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  const handler = createHomeHandler({
    auth,
    users,
    invites: new InviteStore(path.join(folder, "invites.json")),
    inviteOrigin: null,
    apps: [makeApp("ai"), makeApp("broken"), kitchen],
    unavailableApps: new Set(["broken"]),
    loginService: null,
    readServerStatus: async () => ({ problems: ["pretend"] }) as unknown as ServerStatus,
    port,
    allowedHosts: new Set(["127.0.0.1"]),
    secure: false,
    caFile: path.join(folder, "ca.crt"),
    webFolder: path.join(folder, "web"),
  });
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

function get(urlPath: string, username?: string, method = "GET"): Promise<Response> {
  return fetch(origin + urlPath, { method, redirect: "manual", headers: username ? { cookie: cookies[username]! } : {} });
}

test("signed out: app API calls get a 401, and pages go to the login page and back", async () => {
  assert.equal((await get("/ai/api/status")).status, 401);
  assert.equal((await get("/ai/api/logs/some-run", undefined, "DELETE")).status, 401);
  assert.equal((await get("/api/me")).status, 401);
  const page = await get("/ai/?tab=logs");
  assert.equal(page.status, 302);
  assert.equal(page.headers.get("location"), "/login?next=%2Fai%2F%3Ftab%3Dlogs");
});

test("signed in without access: 403 for the API and the page, on every method", async () => {
  assert.equal((await get("/ai/api/status", "nothing")).status, 403);
  assert.equal((await get("/ai/api/logs/some-run", "nothing", "DELETE")).status, 403);
  assert.equal((await get("/ai/", "nothing")).status, 403);
  assert.equal((await get("/ai/assets/index.js", "nothing")).status, 403);
});

test("signed in with access: the app gets the path inside it, and who's asking", async () => {
  const reply = await get("/ai/api/status", "onlyai");
  assert.deepEqual(await reply.json(), { app: "ai", path: "/api/status", user: "onlyai" });
  assert.equal((await get("/ai", "onlyai")).headers.get("location"), "/ai/");
});

test("odd spellings of an app's path never skip the access check", async () => {
  for (const urlPath of ["/x/../ai/api/status", "/ai/./api/status", "/%61i/api/status", "/ai%2Fapi/status", "//ai/api/status"]) {
    const reply = await get(urlPath, "nothing");
    assert.doesNotMatch(await reply.text(), /"app":"ai"/, urlPath);
  }
});

test("/api/me lists only the apps you can open; an account with no list gets every app", async () => {
  const listApps = async (username: string) => ((await (await get("/api/me", username)).json()) as Me).apps.map((app) => app.id);
  assert.deepEqual(await listApps("everything"), ["ai", "broken", "kitchen"]);
  assert.deepEqual(await listApps("onlyai"), ["ai"]);
  assert.deepEqual(await listApps("nothing"), []);
});

test("an app that failed to start says so, without breaking the rest", async () => {
  assert.equal((await get("/broken/api/x", "everything")).status, 503);
  assert.equal((await get("/broken/", "everything")).status, 503);
  const me = (await (await get("/api/me", "everything")).json()) as Me;
  assert.equal(me.apps.find((app) => app.id === "broken")?.available, false);
});

test("only admins can see how the server is doing", async () => {
  assert.equal((await get("/api/server-status")).status, 401);
  assert.equal((await get("/api/server-status", "onlyai")).status, 403);
  assert.deepEqual(await (await get("/api/server-status", "boss")).json(), { problems: ["pretend"] });
});

test("changing someone's apps takes effect on their next request", async () => {
  await users.setApps("onlyai", []);
  assert.equal((await get("/ai/api/status", "onlyai")).status, 403);
  await users.setApps("onlyai", ["ai"]);
  assert.equal((await get("/ai/api/status", "onlyai")).status, 200);
});

test("the login page only sends people to our own addresses", async () => {
  const getTarget = async (next: string) => ((await (await get(`/api/login-target?next=${encodeURIComponent(next)}`)).json()) as { url: string }).url;
  assert.equal(await getTarget("/ai/"), "/ai/");
  assert.equal(await getTarget("https://mac.local:9925/g/home"), "https://mac.local:9925/g/home");
  assert.equal(await getTarget("https://evil.com/"), "/");
});
