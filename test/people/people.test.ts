import assert from "node:assert/strict";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PersonalCalendars } from "../../src/calendars/personal-calendars.ts";
import type { AppEntry } from "../../src/apps.ts";
import type { UserStore } from "../../src/auth/users.ts";
import { createHomeHandler } from "../../src/home.ts";
import { sendJson } from "../../src/http/json.ts";
import type { CreatedLink, PeopleList, ServerStatus } from "../../src/http/protocol.ts";
import { INVITE_TTL_MS, LinkStore, PASSWORD_RESET_TTL_MS } from "../../src/people/one-time-links.ts";
import { makeTestAccounts, PASSWORD } from "../auth/test-accounts.ts";

const LINK_ORIGIN = "https://mac.local:4321";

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
  const testAccounts = await makeTestAccounts();
  ({ folder, users } = testAccounts);
  writeFileSync(path.join(folder, "index.html"), "the built page");
  await users.add("jim", PASSWORD);
  await users.add("dani", PASSWORD, false, ["ai"]);
  cookies = { jim: await testAccounts.signIn("jim"), dani: await testAccounts.signIn("dani") };
  handler = createHomeHandler({
    auth: testAccounts.auth,
    users,
    calendars: new PersonalCalendars(path.join(folder, "personal-calendars.json"), {
      download: async () => "BEGIN:VCALENDAR\r\nEND:VCALENDAR",
    }),
    invites: new LinkStore(path.join(folder, "invites.json"), INVITE_TTL_MS, () => clock),
    passwordResets: new LinkStore(path.join(folder, "password-resets.json"), PASSWORD_RESET_TTL_MS, () => clock),
    linkOrigin: LINK_ORIGIN,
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
  const { url } = (await reply.json()) as CreatedLink;
  assert.ok(url.startsWith(`${LINK_ORIGIN}/invite#`), url);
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
  assert.deepEqual(
    ((await removed.json()) as PeopleList).people.map((person) => person.username),
    ["jim", "dani"],
  );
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
    ["POST", "/api/people/jim/reset-password"],
    ["DELETE", "/api/people/jim"],
    ["POST", "/api/invites", { note: "", apps: ["ai"] }],
    ["DELETE", `/api/invites/${id}`],
  ];
  for (const [method, urlPath, body] of requests) {
    assert.equal((await send(method, urlPath, cookies.dani, body)).status, 403, `dani: ${method} ${urlPath}`);
    assert.equal((await send(method, urlPath, undefined, body)).status, 401, `signed out: ${method} ${urlPath}`);
  }
  const { people, invites } = await getPeople();
  assert.deepEqual(
    people.map(({ username, admin, apps }) => ({ username, admin, apps })),
    [
      { username: "jim", admin: true, apps: null },
      { username: "dani", admin: false, apps: ["ai"] },
    ],
  );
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
  const token = ((await created.json()) as CreatedLink).url.split("#")[1]!;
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
  const [first, second, third, fourth] = [
    await makeInvite(),
    await makeInvite(),
    await makeInvite(),
    await makeInvite(),
  ];
  const differentNames = await Promise.all([accept(first, "sam"), accept(second, "alex")]);
  assert.deepEqual(
    differentNames.map((reply) => reply.status),
    [200, 200],
  );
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
    assert.equal(
      (await send("POST", "/api/invites/check-username", undefined, { token, username: "jim" })).status,
      410,
    );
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

/**
 * Has an admin make a password reset link.
 *
 * @returns the link's secret
 */
async function makePasswordReset(username: string, admin = cookies.jim): Promise<string> {
  const reply = await send("POST", `/api/people/${username}/reset-password`, admin);
  assert.equal(reply.status, 200);
  const { url } = (await reply.json()) as CreatedLink;
  assert.ok(url.startsWith(`${LINK_ORIGIN}/reset-password#`), url);
  return url.split("#")[1]!;
}

const resetPassword = (token: string, password: string) =>
  send("POST", "/api/password-resets/accept", undefined, { token, password });
const logIn = (username: string, password: string) => send("POST", "/api/login", undefined, { username, password });

test("a password reset link: new password, signed in here, signed out everywhere else", async () => {
  const token = await makePasswordReset("dani");
  assert.deepEqual(await (await send("POST", "/api/password-resets/check", undefined, { token })).json(), {
    username: "dani",
  });
  assert.equal((await send("GET", "/api/me", cookies.dani)).status, 200, "nothing changes until it's used");

  assert.match(await getError(await resetPassword(token, "ninechars")), /at least 10/);
  assert.match(await getError(await resetPassword(token, "long".repeat(40))), /at most 128/);
  const changed = await resetPassword(token, "a brand new passphrase");
  assert.equal(changed.status, 200, "a mistake doesn't use up the link");
  const newCookie = changed.headers.get("set-cookie")!.split(";")[0]!;
  assert.equal(((await (await send("GET", "/api/me", newCookie)).json()) as { user: string }).user, "dani");
  assert.equal((await send("GET", "/api/me", cookies.dani)).status, 401);
  assert.equal((await logIn("dani", PASSWORD)).status, 401);
  assert.equal((await logIn("dani", "a brand new passphrase")).status, 200);
  assert.equal((await resetPassword(token, "yet another passphrase")).status, 410, "it works once");
  assert.deepEqual((await users.get("dani"))?.apps, ["ai"]);
});

test("password reset links that are expired, replaced, made up, or for a removed account don't work", async () => {
  const replaced = await makePasswordReset("dani");
  const expired = await makePasswordReset("dani");
  clock += PASSWORD_RESET_TTL_MS + 1;
  const removed = await makePasswordReset("dani");
  await users.remove("dani");
  await users.add("dani", PASSWORD); // the same name, but a new account
  const invite = await makeInvite();
  for (const token of [replaced, expired, removed, invite, "made-up", ""]) {
    assert.equal((await send("POST", "/api/password-resets/check", undefined, { token })).status, 410);
    assert.equal((await resetPassword(token, "a brand new passphrase")).status, 410);
  }
  assert.equal((await logIn("dani", PASSWORD)).status, 200);
  assert.equal((await send("POST", "/api/people/nobody/reset-password", cookies.jim)).status, 400);
});

test("a password reset link stops working when its sender stops being an admin", async () => {
  await send("POST", "/api/people/dani", cookies.jim, { admin: true });
  const token = await makePasswordReset("jim", cookies.dani);
  await send("POST", "/api/people/dani", cookies.jim, { admin: false });
  assert.equal((await resetPassword(token, "a brand new passphrase")).status, 410);
  assert.equal((await logIn("jim", PASSWORD)).status, 200);
});

test("two people using one password reset link at the same moment: only one gets in", async () => {
  const token = await makePasswordReset("dani");
  const replies = await Promise.all([
    resetPassword(token, "the first passphrase"),
    resetPassword(token, "the second passphrase"),
  ]);
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 410]);
});

test("Better Auth's own addresses aren't open to anyone", async () => {
  for (const route of [
    "/api/auth/update-user",
    "/api/auth/sign-in/username",
    "/api/auth/sign-up/email",
    "/api/auth/list-sessions",
    "/api/auth/get-session",
  ]) {
    assert.equal((await send("POST", route, cookies.jim, { username: "dani", password: PASSWORD })).status, 404, route);
  }
});

test("everyone manages only their own calendar, and its link never comes back", async () => {
  const ask = async (method: string, name: string, body?: object) => {
    const response = await fetch(`${origin}/api/my-calendar`, {
      method,
      headers: { cookie: cookies[name] ?? "", "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const link = "https://calendar.example/secret.ics";
  assert.deepEqual(await ask("POST", "dani", { link, isShared: "yes", username: "jim" }), {
    status: 200,
    body: { isAdded: true, isShared: false, name: "" },
  });
  assert.deepEqual((await ask("GET", "jim")).body, { isAdded: false, isShared: false, name: "" });
  assert.deepEqual((await ask("POST", "dani", { link: "", isShared: true })).body, {
    isAdded: true,
    isShared: true,
    name: "",
  });
  assert.equal((await ask("POST", "jim", { link: "http://calendar.example" })).status, 400);
  assert.equal((await ask("GET", "nobody")).status, 401);
  assert.deepEqual((await ask("DELETE", "jim")).body, { isAdded: false, isShared: false, name: "" });
  assert.equal((await ask("GET", "dani")).body.isAdded, true, "jim's delete didn't touch it");

  await send("DELETE", "/api/people/dani", cookies.jim);
  assert.ok(
    !readFileSync(path.join(folder, "personal-calendars.json"), "utf8").includes("secret"),
    "gone with the account",
  );
});
