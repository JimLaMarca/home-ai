import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, mock, test } from "node:test";
import { Hono } from "hono";
import type { HomeEnvironment } from "../src/http/api.ts";
import type { AppEntry } from "../src/http/app-entry.ts";
import { createHomeHandler } from "../src/home.ts";
import type { Me, ServerStatus } from "../src/http/protocol.ts";
import { buildSecurityHeaders } from "../src/http/security-headers.ts";
import { makeHomeOptions, makeMountedApp } from "./home-options.ts";
import { makeTestAccounts, PASSWORD } from "./auth/test-accounts.ts";

const { folder, users, passkeys, auth, signIn } = await makeTestAccounts();

const kitchen: AppEntry = {
  id: "kitchen",
  name: "Kitchen",
  description: "recipes",
  href: "https://mac.local:9925/",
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
  for (const { username } of await users.list()) cookies[username] = await signIn(username);

  server = http.createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  origin = `http://127.0.0.1:${port}`;
  const apps = [makeMountedApp("ai"), makeMountedApp("broken"), kitchen];
  const options = makeHomeOptions(
    { folder, auth, users, passkeys, apps, port },
    {
      unavailableApps: new Set(["broken"]),
      readServerStatus: async () => ({ problems: ["pretend"] }) as unknown as ServerStatus,
      readServerLog: async (name) => (name === "My App" ? { lines: ["it started"], changedAt: null } : null),
      webFolder: path.join(folder, "web"),
    },
  );
  options.appRoutes.delete("broken");
  options.appRoutes.set(
    "ai",
    new Hono<HomeEnvironment>()
      .get("/api/crash", () => {
        throw new Error("secret details");
      })
      .route("/", options.appRoutes.get("ai")!),
  );
  const handler = createHomeHandler(options);
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

function get(urlPath: string, username?: string, method = "GET"): Promise<Response> {
  return fetch(origin + urlPath, {
    method,
    redirect: "manual",
    headers: username ? { cookie: cookies[username]! } : {},
  });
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

test("signed in with access: the app gets the request, and who's asking", async () => {
  const reply = await get("/ai/api/status", "onlyai");
  assert.deepEqual(await reply.json(), { app: "ai", path: "/ai/api/status", user: "onlyai" });
  assert.equal((await get("/ai", "onlyai")).headers.get("location"), "/ai/");
});

test("odd spellings of an app's path never skip the access check", async () => {
  for (const urlPath of [
    "/x/../ai/api/status",
    "/ai/./api/status",
    "/%61i/api/status",
    "/ai%2Fapi/status",
    "//ai/api/status",
  ]) {
    const reply = await get(urlPath, "nothing");
    assert.doesNotMatch(await reply.text(), /"app":"ai"/, urlPath);
  }
});

test("/api/me lists only the apps you can open; an account with no list gets every app", async () => {
  const listApps = async (username: string) =>
    ((await (await get("/api/me", username)).json()) as Me).apps.map((app) => app.id);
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

test("only admins can read the logs of other apps", async () => {
  assert.equal((await get("/api/server-logs/My%20App")).status, 401);
  assert.equal((await get("/api/server-logs/My%20App", "onlyai")).status, 403);
  const reply = await get("/api/server-logs/My%20App", "boss");
  assert.deepEqual(await reply.json(), { lines: ["it started"], changedAt: null });
  assert.equal((await get("/api/server-logs/..%2F.env", "boss")).status, 404);
});

test("changing someone's apps takes effect on their next request", async () => {
  await users.setApps("onlyai", []);
  assert.equal((await get("/ai/api/status", "onlyai")).status, 403);
  await users.setApps("onlyai", ["ai"]);
  assert.equal((await get("/ai/api/status", "onlyai")).status, 200);
});

test("the login page only sends people to our own addresses", async () => {
  const getTarget = async (next: string) =>
    ((await (await get(`/api/login-target?next=${encodeURIComponent(next)}`)).json()) as { url: string }).url;
  assert.equal(await getTarget("/ai/"), "/ai/");
  assert.equal(await getTarget("https://mac.local:9925/g/home"), "https://mac.local:9925/g/home");
  assert.equal(await getTarget("https://evil.com/"), "/");
});

test("a request that makes no sense gets a clear answer, and a crash doesn't show its details", async () => {
  const post = (body: string, urlPath = "/api/login") =>
    fetch(origin + urlPath, { method: "POST", headers: { "content-type": "application/json" }, body });
  assert.equal((await post("{oops")).status, 400);
  assert.equal((await post("{}")).status, 400);
  assert.equal((await post(JSON.stringify({ username: "x".repeat(70_000), password: "" }))).status, 413);
  assert.equal((await get("/%", "everything")).status, 400);

  const printed = mock.method(console, "error", () => {});
  const crash = await get("/ai/api/crash", "everything");
  printed.mock.restore();
  assert.equal(crash.status, 500);
  assert.doesNotMatch(await crash.text(), /secret details/);
  assert.match(String(printed.mock.calls[0]!.arguments[1]), /secret details/, "it's in the terminal");
});

test("every answer has the security headers", async () => {
  for (const urlPath of ["/", "/api/auth", "/ai/", "/nope", "/oidc/auth"]) {
    const { headers } = await get(urlPath, "everything");
    assert.match(headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/, urlPath);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
  }
  const isStrict = (host: string | null) => "strict-transport-security" in buildSecurityHeaders(host);
  assert.deepEqual(["home.example.com", "mac.local", "192.168.1.2", null].map(isStrict), [true, false, false, false]);
});
