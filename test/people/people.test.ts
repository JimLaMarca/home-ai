import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import type { AppEntry } from "../../src/apps.ts";
import { Auth, SESSION_COOKIE } from "../../src/auth/auth.ts";
import { SessionStore } from "../../src/auth/sessions.ts";
import { UserStore } from "../../src/auth/users.ts";
import { createHomeHandler } from "../../src/home.ts";
import { sendJson } from "../../src/http/json.ts";
import type { CreatedInvite, PeopleList, ServerStatus } from "../../src/http/protocol.ts";
import { INVITE_TTL_MS, InviteStore } from "../../src/people/invites.ts";

const PASSWORD = "a long test passphrase";
const INVITE_ORIGIN = "https://mac.local:4321";

function makeApp(id: string): AppEntry {
  return {
    id,
    name: id.toUpperCase(),
    description: id,
    href: `/${id}/`,
    access: { kind: "signed-in", app: id },
    kind: "mounted",
    app: {
      start: async () => {},
      stop: async () => {},
      describe: () => id,
      handleRequest: async ({ response }) => sendJson(response, 200, { app: id }),
    },
  };
}

let handler: http.RequestListener;
let server: http.Server;
let origin = "";
let folder = "";
let users: UserStore;
let clock = Date.now();
let cookies: Record<string, string> = {};

before(async () => {
  server = http.createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/**
 * Fresh accounts for every test: jim is an admin, dani isn't.
 */
beforeEach(async () => {
  clock = Date.now();
  folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-people-"));
  writeFileSync(path.join(folder, "index.html"), "the built page");
  users = new UserStore(path.join(folder, "users.json"));
  const sessions = new SessionStore(path.join(folder, "sessions.json"));
  await users.add("jim", PASSWORD);
  await users.add("dani", PASSWORD, false, ["ai"]);
  cookies = Object.fromEntries(["jim", "dani"].map((name) => [name, `${SESSION_COOKIE}=${sessions.create(name)}`]));
  handler = createHomeHandler({
    auth: new Auth({ users, sessions, alwaysRequired: true }),
    users,
    invites: new InviteStore(path.join(folder, "invites.json"), () => clock),
    inviteOrigin: INVITE_ORIGIN,
    apps: [makeApp("ai"), makeApp("kitchen")],
    unavailableApps: new Set(),
    loginService: null,
    readServerStatus: async () => ({}) as ServerStatus,
    port: Number(new URL(origin).port),
    allowedHosts: new Set(["127.0.0.1"]),
    secure: false,
    caFile: path.join(folder, "ca.crt"),
    webFolder: folder,
  });
});

function send(method: string, urlPath: string, cookie?: string, body: unknown = {}): Promise<Response> {
  return fetch(origin + urlPath, {
    method,
    redirect: "manual",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
  });
}

async function makeInvite(appIds = ["ai"]): Promise<string> {
  const reply = await send("POST", "/api/invites", cookies.jim, { note: "For Sam", apps: appIds });
  assert.equal(reply.status, 200);
  const { url } = (await reply.json()) as CreatedInvite;
  assert.ok(url.startsWith(`${INVITE_ORIGIN}/invite#`), url);
  return url.split("#")[1]!;
}

function accept(token: string, username: string, password = PASSWORD): Promise<Response> {
  return send("POST", "/api/invites/accept", undefined, { token, username, password });
}

async function getError(reply: Response): Promise<string> {
  return ((await reply.json()) as { error: string }).error;
}

async function getPeople(): Promise<PeopleList> {
  return (await (await send("GET", "/api/people", cookies.jim)).json()) as PeopleList;
}

test("invite, join, and get removed: the whole story", async () => {
  const token = await makeInvite();
  assert.equal((await getPeople()).invites[0]?.note, "For Sam");
  const details = await send("POST", "/api/invites/check", undefined, { token });
  assert.deepEqual(await details.json(), { invitedBy: "jim", appNames: ["AI"] });

  const joined = await accept(token, "Sam");
  assert.equal(joined.status, 200);
  const samCookie = joined.headers.get("set-cookie")!.split(";")[0]!;
  assert.equal((await send("GET", "/ai/api/status", samCookie)).status, 200);
  assert.equal((await send("GET", "/kitchen/api/status", samCookie)).status, 403);
  assert.equal((await send("GET", "/api/people", samCookie)).status, 403);
  assert.equal((await send("POST", "/api/login", undefined, { username: "sam", password: PASSWORD })).status, 200);
  assert.deepEqual((await getPeople()).invites, []);

  const removed = await send("DELETE", "/api/people/sam", cookies.jim);
  assert.deepEqual(((await removed.json()) as PeopleList).people.map((person) => person.username), ["jim", "dani"]);
  assert.equal((await send("GET", "/ai/api/status", samCookie)).status, 401);
  assert.equal((await send("POST", "/api/login", undefined, { username: "sam", password: PASSWORD })).status, 401);
});

test("only admins can use any of it, and nobody else gets the page", async () => {
  const token = await makeInvite();
  const { id } = (await getPeople()).invites[0]!;
  const requests: [string, string, unknown?][] = [
    ["GET", "/api/people"],
    ["POST", "/api/people/dani", { admin: true, apps: null }],
    ["POST", "/api/people/jim", { admin: false }],
    ["POST", "/api/people/jim/sign-out"],
    ["DELETE", "/api/people/jim"],
    ["POST", "/api/invites", { note: "", apps: ["ai"] }],
    ["DELETE", `/api/invites/${id}`],
  ];
  for (const [method, urlPath, body] of requests) {
    assert.equal((await send(method, urlPath, cookies.dani, body)).status, 403, `dani: ${method} ${urlPath}`);
    assert.equal((await send(method, urlPath, undefined, body)).status, 401, `signed out: ${method} ${urlPath}`);
  }
  const { people, invites } = await getPeople();
  assert.deepEqual(people.map(({ username, admin, apps }) => ({ username, admin, apps })), [
    { username: "jim", admin: true, apps: null },
    { username: "dani", admin: false, apps: ["ai"] },
  ]);
  assert.equal(invites.length, 1);
  assert.equal((await send("POST", "/api/invites/check", undefined, { token })).status, 200);

  const asDani = await send("GET", "/admin", cookies.dani);
  assert.deepEqual([asDani.status, asDani.headers.get("location")], [302, "/"]);
  assert.equal((await send("GET", "/admin")).headers.get("location"), "/login?next=%2Fadmin");
  assert.equal(await (await send("GET", "/admin", cookies.jim)).text(), "the built page");
});

test("someone who stops being an admin loses access right away, and so do their invites", async () => {
  await send("POST", "/api/people/dani", cookies.jim, { admin: true });
  const created = await send("POST", "/api/invites", cookies.dani, { note: "", apps: ["ai"] });
  const token = ((await created.json()) as CreatedInvite).url.split("#")[1]!;
  await send("POST", "/api/people/dani", cookies.jim, { admin: false });
  assert.equal((await send("GET", "/api/people", cookies.dani)).status, 403);
  assert.equal((await accept(token, "sam")).status, 410);
  assert.deepEqual((await getPeople()).invites, []);
});

test("the username and password are checked, and a mistake doesn't use up the invite", async () => {
  const token = await makeInvite();
  await users.setEmail("dani", "chef@home.local");
  await users.add("alex", PASSWORD);
  await users.remove("alex");
  for (const name of ["jim", " JIM ", "home-ai", "admin", "alex", "chef"]) {
    const check = await send("POST", "/api/invites/check-username", undefined, { token, username: name });
    assert.match(((await check.json()) as { problem: string }).problem, /is taken/, name);
    const reply = await accept(token, name);
    assert.equal(reply.status, 400, name);
    assert.match(await getError(reply), /is taken/, name);
  }
  assert.match(await getError(await accept(token, "../etc")), /letters, digits/);
  assert.match(await getError(await accept(token, "sam", "ninechars")), /at least 10/);
  assert.equal(await users.get("sam"), undefined);

  const free = await send("POST", "/api/invites/check-username", undefined, { token, username: "sam" });
  assert.deepEqual(await free.json(), { problem: null });
  assert.equal((await accept(token, "sam", "tencharsok")).status, 200);
});

test("an invite works once, even when two people use it at the same moment", async () => {
  const token = await makeInvite();
  const statuses = (await Promise.all([accept(token, "sam"), accept(token, "alex")])).map((reply) => reply.status);
  assert.deepEqual(statuses.sort(), [200, 410]);
  assert.equal((await accept(token, "third")).status, 410);
  assert.equal((await users.list()).length, 3);
});

test("two people joining at the same moment both get an account, unless they pick the same name", async () => {
  const [first, second, third, fourth] = [await makeInvite(), await makeInvite(), await makeInvite(), await makeInvite()];
  const differentNames = await Promise.all([accept(first, "sam"), accept(second, "alex")]);
  assert.deepEqual(differentNames.map((reply) => reply.status), [200, 200]);
  const sameName = await Promise.all([accept(third, "robin"), accept(fourth, "robin")]);
  assert.deepEqual(sameName.map((reply) => reply.status).sort(), [200, 400]);
  assert.deepEqual((await users.list()).map((user) => user.username).sort(), ["alex", "dani", "jim", "robin", "sam"]);
});

test("expired, canceled and made-up invites don't work, or say who has an account", async () => {
  const canceled = await makeInvite();
  await send("DELETE", `/api/invites/${(await getPeople()).invites[0]!.id}`, cookies.jim);
  const expired = await makeInvite();
  clock += INVITE_TTL_MS + 1;
  for (const token of [canceled, expired, "made-up", ""]) {
    assert.equal((await send("POST", "/api/invites/check", undefined, { token })).status, 410);
    assert.equal((await send("POST", "/api/invites/check-username", undefined, { token, username: "jim" })).status, 410);
    assert.equal((await accept(token, "sam")).status, 410);
  }
});

test("you can't remove yourself or stop being an admin, but you can change your own apps", async () => {
  assert.equal((await send("DELETE", "/api/people/jim", cookies.jim)).status, 400);
  assert.equal((await send("DELETE", "/api/people/JIM", cookies.jim)).status, 400);
  assert.equal((await send("POST", "/api/people/jim", cookies.jim, { admin: false })).status, 400);
  assert.equal((await send("POST", "/api/people/jim", cookies.jim, { apps: ["ai"] })).status, 200);
  assert.equal((await users.get("jim"))?.admin, true);
});

test("changing someone's apps, and signing them out", async () => {
  assert.equal((await send("POST", "/api/people/dani", cookies.jim, { apps: ["ai", "made-up"] })).status, 400);
  await send("POST", "/api/people/dani", cookies.jim, { apps: ["kitchen"] });
  assert.equal((await send("GET", "/ai/api/status", cookies.dani)).status, 403);
  await send("POST", "/api/people/dani", cookies.jim, { apps: null });
  assert.equal((await send("GET", "/ai/api/status", cookies.dani)).status, 200);
  await send("POST", "/api/people/dani/sign-out", cookies.jim);
  assert.equal((await send("GET", "/ai/api/status", cookies.dani)).status, 401);
});

test("the invites file is private and never holds the link's secret, and the list has no password hashes", async () => {
  const token = await makeInvite();
  const file = path.join(folder, "invites.json");
  assert.ok(!readFileSync(file, "utf8").includes(token));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.doesNotMatch(await (await send("GET", "/api/people", cookies.jim)).text(), /scrypt|tokenHash/);
});
