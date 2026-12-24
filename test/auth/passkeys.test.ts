import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { PASSKEY_COOKIE } from "../../src/auth/passkey-plugin.ts";
import { PASSKEY_TIME_LIMIT_MS } from "../../src/auth/passkey-setups.ts";
import { RECENT_SIGN_IN_MS } from "../../src/auth/passkeys.ts";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { createHomeHandler } from "../../src/home.ts";
import type { MyPasskeys } from "../../src/http/protocol.ts";
import {
  buildLinkAddress,
  createPasswordReset,
  openInvites,
  openPasswordResets,
} from "../../src/people/one-time-links.ts";
import { makeHomeOptions, makeMountedApp } from "../home-options.ts";
import { PretendDevice } from "./pretend-device.ts";
import { makeTestAccounts, PASSWORD } from "./test-accounts.ts";

let server: http.Server;
let handler: http.RequestListener;
let port = 0;
let origin = "";
let accounts: Awaited<ReturnType<typeof makeTestAccounts>>;
let jimCookie = "";
let phone: PretendDevice;

before(async () => {
  server = http.createServer((request, response) => handler(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  origin = `http://mac.local:${port}`;
});
after(() => server.close());
beforeEach(async () => {
  accounts = await makeTestAccounts({ passkeyOrigin: origin });
  await accounts.users.add("jim", PASSWORD);
  await accounts.users.add("dani", PASSWORD, false, ["ai"]);
  jimCookie = await accounts.signIn("jim");
  phone = new PretendDevice(origin);
  useServer({ passwordsAllowed: true });
});
afterEach(() => rmSync(accounts.folder, { recursive: true, force: true }));

function useServer({ passwordsAllowed }: { passwordsAllowed: boolean }): void {
  const options = makeHomeOptions(
    { ...accounts, apps: [makeMountedApp("ai")], port },
    { passwordsAllowed, allowedHosts: new Set(["mac.local", "127.0.0.1"]) },
  );
  handler = createHomeHandler(options);
}

type Reply = { status: number; body: any; cookies: Record<string, string> };

/**
 * Sends a request to home by name. (fetch doesn't let you choose the Host header.)
 */
function send(method: string, urlPath: string, cookie = "", body: unknown = {}, host = `mac.local:${port}`) {
  return new Promise<Reply>((resolve, reject) => {
    const headers = { host, cookie, "content-type": "application/json", "user-agent": "pretend iPhone" };
    const request = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers }, async (response) => {
      const text = (await response.toArray()).join("");
      const setCookies = (response.headers["set-cookie"] ?? []).map((line) => line.split(";")[0]!.split(/=(.*)/s));
      resolve({
        status: response.statusCode!,
        body: JSON.parse(text),
        cookies: Object.fromEntries(setCookies.map(([name, value]) => [name, value])),
      });
    });
    request.on("error", reject);
    request.end(method === "POST" ? JSON.stringify(body) : undefined);
  });
}

const getQuestionCookie = (reply: Reply) => `${PASSKEY_COOKIE}=${reply.cookies[PASSKEY_COOKIE]}`;
const getSessionCookie = (reply: Reply) => `${SESSION_COOKIE}=${reply.cookies[SESSION_COOKIE]}`;
const getUser = async (cookie: string) => (await send("GET", "/api/auth", cookie)).body.user;

/**
 * Adds a passkey to an account that's signed in.
 */
async function addPasskey(cookie: string, device = phone): Promise<Reply> {
  const start = await send("POST", "/api/my-passkeys/start", cookie);
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const answer = device.makePasskey(start.body);
  return send("POST", "/api/my-passkeys/finish", `${cookie}; ${getQuestionCookie(start)}`, { answer });
}

async function signIn(device = phone): Promise<Reply> {
  const start = await send("POST", "/api/passkey-sign-in/start");
  const answer = device.signIn(start.body);
  return send("POST", "/api/passkey-sign-in/finish", getQuestionCookie(start), { answer });
}

function makeResetLink(username: string): Promise<string> {
  return accounts.users.get(username).then((user) => {
    const resets = openPasswordResets(path.join(accounts.folder, "password-resets.json"));
    return createPasswordReset(resets, user!, "jim").token;
  });
}

function makeInvite(): string {
  const invites = openInvites(path.join(accounts.folder, "invites.json"));
  return invites.create({ note: "", apps: ["ai"], createdBy: "jim" }).token;
}

/**
 * Goes through a link with a passkey.
 *
 * @param start which link, and what to send
 */
async function finishLink(start: Reply, device = phone): Promise<Reply> {
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const answer = device.makePasskey(start.body);
  return send("POST", "/api/links/finish-passkey", getQuestionCookie(start), { answer });
}

test("add a passkey, sign in with it, and remove it", async () => {
  const added = await addPasskey(jimCookie);
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const mine = added.body as MyPasskeys;
  assert.deepEqual(
    mine.passkeys.map(({ name }) => name),
    ["iPhone"],
  );
  assert.equal(mine.address, null);

  const signedIn = await signIn();
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
  assert.equal(await getUser(getSessionCookie(signedIn)), "jim");

  const removed = await send("DELETE", `/api/my-passkeys/${mine.passkeys[0]!.id}`, jimCookie);
  assert.deepEqual(removed.body.passkeys, []);
  assert.equal((await signIn()).status, 400);
  assert.equal((await send("POST", "/api/login", "", { username: "jim", password: PASSWORD })).status, 200);
});

test("the device gets asked for a real check, and sees the username", async () => {
  const { body } = await send("POST", "/api/my-passkeys/start", jimCookie);
  assert.deepEqual([body.rp.id, body.user.name, body.user.displayName], ["mac.local", "jim", "jim"]);
  assert.equal(body.authenticatorSelection.userVerification, "required");
  assert.equal(body.authenticatorSelection.residentKey, "required");
});

test("an answer from a fake site, or without Face ID, doesn't sign anyone in", async () => {
  await addPasskey(jimCookie);
  phone.origin = `http://mac.local.evil.example:${port}`;
  assert.equal((await signIn()).status, 400);
  phone.origin = `http://kitchen.mac.local:${port}`;
  assert.equal((await signIn()).status, 400);
  phone.origin = origin;
  phone.checksFace = false;
  const refused = await signIn();
  assert.equal(refused.status, 400);
  assert.equal(refused.cookies[SESSION_COOKIE], undefined);
  phone.checksFace = true;
  assert.equal((await signIn()).status, 200);
});

test("an answer works once, only in the browser that asked, and only for a while", async () => {
  await addPasskey(jimCookie);
  const start = await send("POST", "/api/passkey-sign-in/start");
  const answer = phone.signIn(start.body);
  const finish = (cookie: string) => send("POST", "/api/passkey-sign-in/finish", cookie, { answer });
  assert.equal((await finish("")).status, 400, "no cookie");
  const other = await send("POST", "/api/passkey-sign-in/start");
  assert.equal((await finish(getQuestionCookie(other))).status, 400, "another browser's cookie");
  assert.equal((await finish(getQuestionCookie(start))).status, 200);
  assert.equal((await finish(getQuestionCookie(start))).status, 400, "used already");

  const late = await send("POST", "/api/passkey-sign-in/start");
  const lateAnswer = phone.signIn(late.body);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + PASSKEY_TIME_LIMIT_MS + 1000 });
  try {
    const reply = await send("POST", "/api/passkey-sign-in/finish", getQuestionCookie(late), { answer: lateAnswer });
    assert.equal(reply.status, 400);
  } finally {
    mock.timers.reset();
  }
});

test("you need to be signed in, and recently, to add one", async () => {
  for (const [method, route] of [
    ["GET", "/api/my-passkeys"],
    ["POST", "/api/my-passkeys/start"],
    ["POST", "/api/my-passkeys/finish"],
    ["DELETE", "/api/my-passkeys/some-id"],
  ] as const)
    assert.equal((await send(method, route)).status, 401, route);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + RECENT_SIGN_IN_MS + 1000 });
  try {
    assert.equal((await send("GET", "/api/my-passkeys", jimCookie)).body.signedInRecently, false);
    const refused = await send("POST", "/api/my-passkeys/start", jimCookie);
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /Sign in again/);
  } finally {
    mock.timers.reset();
  }
});

test("a question one person started can't be finished by someone else, or from the page for links", async () => {
  const daniCookie = await accounts.signIn("dani");
  const start = await send("POST", "/api/my-passkeys/start", jimCookie);
  const answer = phone.makePasskey(start.body);
  const asDani = await send("POST", "/api/my-passkeys/finish", `${daniCookie}; ${getQuestionCookie(start)}`, {
    answer,
  });
  assert.equal(asDani.status, 400);

  const again = await send("POST", "/api/my-passkeys/start", jimCookie);
  const signedOut = await send("POST", "/api/links/finish-passkey", getQuestionCookie(again), {
    answer: phone.makePasskey(again.body),
  });
  assert.equal(signedOut.status, 400);
  assert.equal(signedOut.cookies[SESSION_COOKIE], undefined);
  assert.deepEqual(await accounts.passkeys.list("jim"), []);
  assert.deepEqual(await accounts.passkeys.list("dani"), []);
});

test("you can't see or remove someone else's", async () => {
  const { body } = await addPasskey(jimCookie);
  const daniCookie = await accounts.signIn("dani");
  assert.deepEqual((await send("GET", "/api/my-passkeys", daniCookie)).body.passkeys, []);
  await send("DELETE", `/api/my-passkeys/${body.passkeys[0].id}`, daniCookie);
  assert.equal((await accounts.passkeys.list("jim")).length, 1);
});

test("joining from an invite with Face ID, without a password", async () => {
  const token = makeInvite();
  const start = (username: string) => send("POST", "/api/invites/start-passkey", "", { token, username });
  assert.equal((await start("jim")).status, 400, "taken");
  assert.equal((await start("../etc")).status, 400);
  const unfinished = await start("sam");
  assert.equal(await accounts.users.get("sam"), undefined, "nothing is made until the passkey is checked");

  const wrongSite = new PretendDevice("https://evil.example");
  assert.equal((await finishLink(unfinished, wrongSite)).status, 400);
  assert.equal(await accounts.users.get("sam"), undefined);

  const joined = await finishLink(await start("Sam"));
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(await getUser(getSessionCookie(joined)), "sam");
  assert.deepEqual((await accounts.users.get("sam"))?.apps, ["ai"]);
  assert.equal(await accounts.users.hasPassword("sam"), false);
  assert.equal(await getUser(getSessionCookie(await signIn())), "sam");
  assert.equal((await start("alex")).status, 410, "the invite is used up");

  for (const password of ["", PASSWORD, "x".repeat(200)])
    assert.equal((await send("POST", "/api/login", "", { username: "sam", password })).status, 401);
  await accounts.users.setPassword("sam", PASSWORD); // npm run user -- passwd sam
  assert.equal((await send("POST", "/api/login", "", { username: "sam", password: PASSWORD })).status, 200);
});

test("two devices finishing one invite: only one gets an account", async () => {
  const token = makeInvite();
  const starts = [
    await send("POST", "/api/invites/start-passkey", "", { token, username: "sam" }),
    await send("POST", "/api/invites/start-passkey", "", { token, username: "alex" }),
  ];
  const replies = await Promise.all(starts.map((start) => finishLink(start, new PretendDevice(origin))));
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 410]);
  assert.match(replies.find((reply) => reply.status === 410)!.body.error, /invite link doesn't work/);
  assert.equal(await accounts.users.count(), 3);
});

test("a reset link with Face ID replaces every other way in, on the same phone too", async () => {
  await addPasskey(await accounts.signIn("dani"));
  const oldCookie = getSessionCookie(await signIn());
  const token = await makeResetLink("dani");
  const start = await send("POST", "/api/password-resets/start-passkey", "", { token });
  assert.deepEqual(start.body.excludeCredentials, [], "so the phone they have now can be used again");
  assert.equal(await getUser(oldCookie), "dani", "nothing changes until it's finished");

  const lostPhone = phone;
  const newPhone = new PretendDevice(origin);
  const finished = await finishLink(start, newPhone);
  assert.equal(finished.status, 200, JSON.stringify(finished.body));
  assert.equal(await getUser(getSessionCookie(finished)), "dani");
  assert.equal(await getUser(oldCookie), null);
  assert.equal((await signIn(lostPhone)).status, 400);
  assert.equal((await send("POST", "/api/login", "", { username: "dani", password: PASSWORD })).status, 401);
  assert.equal((await signIn(newPhone)).status, 200);
  assert.equal((await send("POST", "/api/password-resets/start-passkey", "", { token })).status, 410);
});

test("a reset link with a new password forgets the old passkeys", async () => {
  await addPasskey(await accounts.signIn("dani"));
  const token = await makeResetLink("dani");
  const body = { token, password: "a brand new passphrase" };
  assert.equal((await send("POST", "/api/password-resets/accept", "", { ...body, password: "short" })).status, 400);
  assert.equal((await signIn()).status, 200, "a mistake changes nothing");
  assert.equal((await send("POST", "/api/password-resets/accept", "", body)).status, 200);
  assert.equal((await signIn()).status, 400);
});

test("a link that's canceled while someone looks at their phone doesn't work anymore", async () => {
  const token = await makeResetLink("dani");
  const start = await send("POST", "/api/password-resets/start-passkey", "", { token });
  await makeResetLink("dani"); // a newer one replaces it
  assert.equal((await finishLink(start)).status, 410);
  assert.equal(await accounts.users.hasPassword("dani"), true);
});

test("behind a proxy, no password gets anyone in, and links set up passkeys", async () => {
  useServer({ passwordsAllowed: false });
  assert.deepEqual((await send("GET", "/api/sign-in-options")).body, { passkeys: true, passwords: false });
  const resetToken = await makeResetLink("jim");
  for (const [route, body] of [
    ["/api/login", { username: "jim", password: PASSWORD }],
    ["/api/invites/accept", { token: makeInvite(), username: "sam", password: PASSWORD }],
    ["/api/password-resets/accept", { token: resetToken, password: PASSWORD }],
  ] as const) {
    const refused = await send("POST", route, "", body);
    assert.equal(refused.status, 403, route);
    assert.equal(refused.cookies[SESSION_COOKIE], undefined);
  }
  const start = await send("POST", "/api/password-resets/start-passkey", "", { token: resetToken });
  const cookie = getSessionCookie(await finishLink(start));
  assert.equal(await getUser(cookie), "jim");

  await accounts.users.setPassword("jim", PASSWORD); // a password that only works at home
  const freshCookie = getSessionCookie(await signIn());
  const [only] = (await accounts.passkeys.list("jim")).map(({ id }) => id);
  const refused = await send("DELETE", `/api/my-passkeys/${only}`, freshCookie);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /only way to sign in/);
});

test("passkeys are only offered at the address they're for", async () => {
  const atAddress = await send("GET", "/api/sign-in-options", "", {}, `127.0.0.1:${port}`);
  assert.deepEqual(atAddress.body, { passkeys: false, passwords: true });
  const mine = await send("GET", "/api/my-passkeys", jimCookie, {}, `127.0.0.1:${port}`);
  assert.equal(mine.body.address, origin);
  assert.equal(buildLinkAddress(origin, "invite", "secret"), `${origin}/invite#secret`);
});

test("removing an account removes its passkeys, and unanswered questions don't pile up", async () => {
  await addPasskey(await accounts.signIn("dani"));
  await accounts.users.remove("dani");
  assert.equal((await signIn()).status, 400);
  const { adapter } = await accounts.accounts.$context;
  assert.deepEqual(await adapter.findMany({ model: "passkey" }), []);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + PASSKEY_TIME_LIMIT_MS + 1000 });
  try {
    await send("POST", "/api/passkey-sign-in/start");
    assert.equal((await adapter.findMany({ model: "verification" })).length, 1);
  } finally {
    mock.timers.reset();
  }
});

test("a stranger can't ask for endless sign-ins, and nonsense gets a plain refusal", async () => {
  for (const answer of [undefined, "x", {}, { id: "x" }, { id: "x", response: {} }])
    assert.equal((await send("POST", "/api/passkey-sign-in/finish", "", { answer })).status, 400);
  const statuses = [];
  for (let count = 0; count < 61; count++) statuses.push((await send("POST", "/api/passkey-sign-in/start")).status);
  assert.deepEqual([statuses[59], statuses[60]], [200, 429]);
});
