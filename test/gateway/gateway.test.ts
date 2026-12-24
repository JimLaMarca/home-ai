import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { AppEntry } from "../../src/http/app-entry.ts";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { OWNER_COOKIE } from "../../src/gateway/cookies.ts";
import { AppSignIns } from "../../src/gateway/app-sign-ins.ts";
import { createGatewayHandler } from "../../src/gateway/gateway.ts";
import { makeTestAccounts, PASSWORD } from "../auth/test-accounts.ts";

const HOME = "https://mac.local:4321";
const { folder, users, auth } = await makeTestAccounts();

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };
type SeenRequest = { url: string; headers: http.IncomingHttpHeaders; bodyLength: number };

let app: http.Server;
let gateway: http.Server;
let gatewayPort = 0;
let boardGateway: http.Server; // the same pretend app, set up as one without accounts
let boardPort = 0;
let seen: SeenRequest | null = null; // the last request that reached the pretend app
let jim = "";
let dani = "";
let guest = "";

function listenAnywhere(server: http.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

before(async () => {
  await users.add("jim", PASSWORD);
  await users.add("dani", PASSWORD, false, ["kitchen"]);
  await users.add("guest", PASSWORD, false, ["ai"]);
  jim = await auth.startSession("jim", PASSWORD);
  dani = await auth.startSession("dani", PASSWORD);
  guest = await auth.startSession("guest", PASSWORD);

  app = http.createServer(async (request, response) => {
    let bodyLength = 0;
    for await (const chunk of request) bodyLength += (chunk as Buffer).length;
    seen = { url: request.url!, headers: request.headers, bodyLength };
    response.setHeader("set-cookie", [
      "mealie.access_token=fresh; Path=/",
      `${SESSION_COOKIE}=evil; Path=/`,
      "_session=evil",
      "home_ai_x=evil",
    ]);
    if (request.url === "/a-page") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.setHeader("etag", "old");
      return response.end("<body><p>Crème</p></body>");
    }
    if (request.url!.startsWith("/api/calendar")) {
      response.setHeader("content-type", "application/json");
      response.setHeader("etag", "old");
      return response.end(request.url!.includes("broken") ? "not JSON" : '{"events":["family"]}');
    }
    if (request.url === "/photo") response.setHeader("content-type", "image/webp");
    response.end("from the app");
  });
  const appPort = await listenAnywhere(app);

  gateway = http.createServer((request, response) => handler(request, response));
  gatewayPort = await listenAnywhere(gateway);
  const kitchen: AppEntry & { kind: "external" } = {
    id: "kitchen",
    name: "Kitchen",
    description: "recipes",
    href: `https://mac.local:${gatewayPort}/`,
    kind: "external",
    app: {
      port: gatewayPort,
      upstreamUrl: `http://127.0.0.1:${appPort}`,
      loginCookies: [
        { name: "mealie.access_token", path: "/" },
        { name: "session", path: "/" },
      ],
      tokenCookie: "mealie.access_token",
      blockedPaths: ["/api/auth/token"],
      topBarSelector: ".top-bar",
    },
  };
  const handler = createGatewayHandler({
    app: kitchen,
    auth,
    allowedHosts: new Set(["mac.local", "127.0.0.1"]),
    homeOrigin: HOME,
    appSignIns: new AppSignIns(),
  });

  boardGateway = http.createServer((request, response) => boardHandler(request, response));
  boardPort = await listenAnywhere(boardGateway);
  const board: AppEntry & { kind: "external" } = {
    ...kitchen,
    id: "board",
    name: "Board",
    href: `https://mac.local:${boardPort}/`,
    app: {
      port: boardPort,
      upstreamUrl: `http://127.0.0.1:${appPort}`,
      changedReplies: {
        paths: ["/api/calendar"],
        change: async (body, url) => ({ ...(body as object), added: url.searchParams.get("days") }),
      },
    },
  };
  const boardHandler = createGatewayHandler({
    app: board,
    auth,
    allowedHosts: new Set(["mac.local"]),
    homeOrigin: HOME,
    appSignIns: new AppSignIns(),
  });
});
after(() => {
  gateway.close();
  boardGateway.close();
  app.close();
  rmSync(folder, { recursive: true, force: true });
});

/**
 * Sends a request to the gateway. Uses node:http because fetch won't let us set Host.
 */
function send(
  urlPath: string,
  options: { method?: string; headers?: http.OutgoingHttpHeaders; body?: Buffer; port?: number } = {},
): Promise<Reply> {
  const port = options.port ?? gatewayPort;
  seen = null;
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: urlPath,
        method: options.method ?? "GET",
        headers: { host: `mac.local:${port}`, ...options.headers },
      },
      async (response) => {
        let body = "";
        for await (const chunk of response) body += String(chunk);
        resolve({ status: response.statusCode!, headers: response.headers, body });
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });
}

const page = { "sec-fetch-mode": "navigate" };
const homeLogin = (token: string) => `${SESSION_COOKIE}=${token}`;

/**
 * Finds the owner cookie in a reply, as the browser would send it back.
 */
function getOwnerCookie(reply: Reply): string {
  return reply.headers["set-cookie"]!.find((cookie) => cookie.startsWith(OWNER_COOKIE))!.split(";")[0]!;
}

test("signed out: pages go to the home login and back, background requests get a 401", async () => {
  const reply = await send("/g/home?page=2", { headers: page });
  assert.equal(reply.status, 302);
  assert.equal(
    reply.headers.location,
    `${HOME}/login?next=${encodeURIComponent(`https://mac.local:${gatewayPort}/g/home?page=2`)}`,
  );
  assert.equal((await send("/api/recipes", { headers: { accept: "application/json" } })).status, 401);
  assert.equal((await send("/api/recipes", { method: "POST" })).status, 401);
  assert.equal((await send("/api/recipes", { headers: { cookie: homeLogin("made-up") } })).status, 401);
  assert.equal(seen, null, "nothing reached the app");
});

test("signed in without kitchen access: 403, and nothing reaches the app", async () => {
  const reply = await send("/", { headers: { ...page, cookie: homeLogin(guest) } });
  assert.equal(reply.status, 403);
  assert.match(reply.body, /can't open Kitchen/);
  assert.equal((await send("/api/recipes", { headers: { cookie: homeLogin(guest) } })).status, 403);
  assert.equal(seen, null);
});

test("unknown addresses are refused, and our other addresses go to the main one", async () => {
  const cookie = homeLogin(jim);
  assert.equal((await send("/", { headers: { host: `evil.com:${gatewayPort}`, cookie } })).status, 403);
  assert.equal((await send("/", { headers: { host: "mac.local:4321", cookie } })).status, 403);
  const reply = await send("//evil.com/x", { headers: { host: `127.0.0.1:${gatewayPort}`, cookie } });
  assert.equal(new URL(reply.headers.location!).host, `mac.local:${gatewayPort}`);
  assert.equal(seen, null);
});

test("home's cookies never reach the app, and the app can't set them", async () => {
  const cookie = `${homeLogin(jim)}; theme=dark; _session=a; _session.sig=b; _interaction=c; home_ai_gateway_owner=d`;
  const reply = await send("/", { headers: { ...page, cookie } });
  assert.equal(reply.status, 200);
  assert.equal(seen!.headers.cookie, "theme=dark");
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(jim));
  assert.doesNotMatch(reply.headers["set-cookie"]!.join("\n"), /evil/);
  assert.ok(reply.headers["set-cookie"]!.includes("mealie.access_token=fresh; Path=/"));
});

test("false headers about where a request came from are replaced", async () => {
  await send("/", {
    headers: {
      cookie: homeLogin(jim),
      "x-forwarded-for": "6.6.6.6",
      "x-forwarded-user": "admin",
      "x-real-ip": "6.6.6.6",
      forwarded: "for=6.6.6.6",
    },
  });
  assert.equal(seen!.headers["x-forwarded-for"], "127.0.0.1");
  assert.equal(seen!.headers["x-forwarded-proto"], "https");
  assert.equal(seen!.headers["x-forwarded-host"], `mac.local:${gatewayPort}`);
  assert.equal(seen!.headers["x-forwarded-user"], undefined);
  assert.equal(seen!.headers["x-real-ip"], undefined);
  assert.equal(seen!.headers.forwarded, undefined);
});

test("the app's login works only with the home login it was made under", async () => {
  const appLogin = "mealie.access_token=jims; session=half-done";
  const owner = getOwnerCookie(await send("/", { headers: { cookie: homeLogin(jim) } }));

  await send("/api/recipes", {
    headers: { cookie: `${homeLogin(jim)}; ${owner}; ${appLogin}`, authorization: "Bearer jims" },
  });
  assert.equal(seen!.headers.cookie, appLogin);
  assert.equal(seen!.headers.authorization, "Bearer jims");

  // dani signs in on the same browser: jim's app login is held back, and cleared.
  const reply = await send("/", {
    headers: { cookie: `${homeLogin(dani)}; ${owner}; ${appLogin}`, authorization: "Bearer jims" },
  });
  assert.equal(seen!.headers.cookie, undefined);
  assert.equal(seen!.headers.authorization, undefined);
  assert.ok(reply.headers["set-cookie"]!.some((cookie) => cookie.startsWith("session=; Path=/; Max-Age=0")));

  // A tab jim left open still sends jim's token next to dani's cookie.
  const danisOwner = getOwnerCookie(reply);
  await send("/api/recipes", {
    headers: { cookie: `${homeLogin(dani)}; ${danisOwner}; mealie.access_token=danis`, authorization: "Bearer jims" },
  });
  assert.equal(seen!.headers.authorization, undefined);
});

test("an app without accounts gets no cookies, sets none, and still needs the home login", async () => {
  const cookie = `${homeLogin(jim)}; mealie.access_token=jims; theme=dark`;
  const reply = await send("/", { port: boardPort, headers: { cookie, authorization: "Bearer jims" } });
  assert.equal(reply.status, 200);
  assert.equal(seen!.headers.cookie, undefined);
  assert.equal(seen!.headers.authorization, undefined);
  // Not even the owner cookie: Kitchen uses it to notice an earlier person's login.
  assert.equal(reply.headers["set-cookie"], undefined);

  assert.equal((await send("/", { port: boardPort })).status, 401);
  assert.equal((await send("/", { port: boardPort, headers: { cookie: homeLogin(dani) } })).status, 403);
});

test("the app's offline script is replaced with one that keeps no pages, even when signed out", async () => {
  for (const cookie of ["", homeLogin(jim)]) {
    const reply = await send("/sw.js", { headers: { "service-worker": "script", cookie } });
    assert.equal(reply.status, 200);
    assert.match(reply.headers["content-type"]!, /javascript/);
    assert.match(reply.body, /caches\.delete/);
  }
  assert.equal(seen, null, "the app's own script is never used");
});

test("the app's own password login is blocked, however it's spelled", async () => {
  const headers = { cookie: homeLogin(jim) };
  for (const urlPath of [
    "/api/auth/token",
    "/api/auth/%74oken",
    "/api/auth/token/",
    "/api/auth/token?x=1",
    "/api/x/../auth/token",
    "/api/auth%2Ftoken",
    "/api/auth/%zz",
  ]) {
    assert.equal((await send(urlPath, { method: "POST", headers })).status, 403, urlPath);
  }
  assert.equal(seen, null);
  assert.equal((await send("/api/auth/refresh", { headers })).status, 200);
});

test("uploads arrive whole", async () => {
  const body = Buffer.alloc(5_000_000, 7);
  const reply = await send("/api/recipes/image?x=%2F", { method: "PUT", headers: { cookie: homeLogin(jim) }, body });
  assert.equal(reply.body, "from the app");
  assert.equal(seen!.bodyLength, body.length);
  assert.equal(seen!.url, "/api/recipes/image?x=%2F");
});

test("signing out at home, or losing access, locks the app right away", async () => {
  const cookie = homeLogin(dani);
  assert.equal((await send("/", { headers: { cookie } })).status, 200);
  await users.setApps("dani", []);
  assert.equal((await send("/", { headers: { cookie } })).status, 403);
  await auth.logout(cookie);
  assert.equal((await send("/", { headers: { cookie } })).status, 401);
});

test("pages get a link back home, and never from an old copy", async () => {
  const cookie = homeLogin(jim);
  const headers = { ...page, cookie, "if-none-match": "old", "accept-encoding": "gzip" };
  const reply = await send("/a-page", { headers });
  assert.equal(seen!.headers["if-none-match"], undefined);
  assert.equal(seen!.headers["accept-encoding"], undefined);
  assert.equal(reply.headers.etag, undefined);
  assert.equal(Number(reply.headers["content-length"]), Buffer.byteLength(reply.body));
  assert.match(
    reply.body,
    /^<body><p>Crème<\/p><script>.*"href":"https:\/\/mac\.local:4321\/"}\], "\.top-bar"\);<\/script><\/body>$/s,
  );
  assert.ok(
    !reply.headers["set-cookie"]!.some((value) => value.startsWith(SESSION_COOKIE)),
    "cookies are still filtered",
  );
});

test("home can add to an app's replies, for people who may open it", async () => {
  const askBoard = (path: string, cookie = homeLogin(jim)) =>
    send(path, { port: boardPort, headers: cookie ? { cookie } : {} });
  const reply = await askBoard("/api/calendar?days=3");
  assert.deepEqual(JSON.parse(reply.body), { events: ["family"], added: "3" });
  assert.equal(reply.headers["cache-control"], "no-store");
  assert.equal(reply.headers.etag, undefined);
  assert.equal((await askBoard("/api/calendar?broken")).body, "not JSON", "goes through as it is");
  assert.equal((await askBoard("/api/calendar", homeLogin(guest))).status, 403);
  assert.equal((await askBoard("/api/calendar", "")).status, 401);
});

test("photos and background requests aren't touched", async () => {
  const cookie = homeLogin(jim);
  assert.equal((await send("/photo", { headers: { ...page, cookie } })).body, "from the app");
  const background = await send("/a-page", { headers: { cookie, "sec-fetch-mode": "cors", "if-none-match": "old" } });
  assert.equal(background.body, "<body><p>Crème</p></body>");
  assert.equal(seen!.headers["if-none-match"], "old");
});

test("when the app is down, people get a readable page", async () => {
  await new Promise((resolve) => app.close(resolve));
  const reply = await send("/", { headers: { ...page, cookie: homeLogin(jim) } });
  assert.equal(reply.status, 502);
  assert.match(reply.body, /Kitchen isn't running/);
  assert.equal((await send("/api/recipes", { headers: { cookie: homeLogin(jim) } })).status, 502);
});

test("behind a proxy, an app answers to its own name without a port", async () => {
  const app: AppEntry & { kind: "external" } = {
    id: "kitchen",
    name: "Kitchen",
    description: "recipes",
    href: "https://kitchen.example.com/",
    kind: "external",
    app: { port: 9925, upstreamUrl: "http://127.0.0.1:1" },
  };
  const allowedHosts = new Set(["kitchen.example.com"]);
  const server = http.createServer(
    createGatewayHandler({
      app,
      auth,
      allowedHosts,
      homeOrigin: "https://home.example.com",
      appSignIns: new AppSignIns(),
    }),
  );
  const port = await listenAnywhere(server);
  const open = (host: string) =>
    new Promise<http.IncomingMessage>((resolve) =>
      http.get({ port, host: "127.0.0.1", path: "/r", headers: { ...page, host } }, (reply) => resolve(reply.resume())),
    );
  const reply = await open("kitchen.example.com");
  assert.match(reply.headers.location!, /^https:\/\/home\.example\.com\/open\/kitchen\?state=[\w-]{43}&path=%2Fr$/);
  assert.equal((await open("kitchen.example.com:9925")).statusCode, 403);
  server.close().closeAllConnections();
});
