import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, mock, test } from "node:test";
import { SESSION_COOKIE } from "../../src/auth/session-cookie.ts";
import { APP_SIGN_IN_MS, AppSignIns } from "../../src/gateway/app-sign-ins.ts";
import { createGatewayHandler } from "../../src/gateway/gateway.ts";
import { ENTER_PATH, STATE_COOKIE } from "../../src/gateway/open-app.ts";
import { createHomeHandler } from "../../src/home.ts";
import type { ExternalAppEntry } from "../../src/http/app-entry.ts";
import { createListener } from "../../src/http/listener.ts";
import { makeTestAccounts, PASSWORD } from "../auth/test-accounts.ts";
import { makeHomeOptions } from "../home-options.ts";

// Home and its apps on names of their own, behind a proxy.
const HOME = "home.example.com";
const accounts = await makeTestAccounts();
const { users, signIn, auth } = accounts;
const servers: http.Server[] = [];
const ports: Record<string, number> = {};
let appCookies: string | undefined;

async function serve(name: string, server: http.Server): Promise<void> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  ports[name] = (server.address() as AddressInfo).port;
}

before(async () => {
  await users.add("jim", PASSWORD);
  await users.add("dani", PASSWORD, false, ["ai"]);
  const upstream = http.createServer((request, response) => {
    appCookies = request.headers.cookie;
    if (request.url === "/photo.webp") response.setHeader("cache-control", "public, max-age=3600");
    response.end(`app ${request.url}`);
  });
  await serve("upstream", upstream);

  const makeApp = (id: string): ExternalAppEntry => ({
    id,
    name: id,
    description: "",
    href: `https://${id}.example.com/`,
    kind: "external",
    app: { port: 1, upstreamUrl: `http://127.0.0.1:${ports.upstream}`, loginCookies: [{ name: "app", path: "/" }] },
  });
  const apps = [makeApp("kitchen"), makeApp("family")];
  const appSignIns = new AppSignIns();
  const changes = { appSignIns, secure: true, behindProxy: true, publicHost: HOME, allowedHosts: new Set([HOME]) };
  const onHome = createHomeHandler(makeHomeOptions({ ...accounts, apps, port: 443 }, changes));
  const listener = { port: 443, tls: null, behindProxy: true };
  await serve(HOME, createListener({ ...listener, allowedHosts: new Set([HOME]), onRequest: onHome }) as http.Server);
  for (const app of apps) {
    const allowedHosts = new Set([new URL(app.href).hostname]);
    const onRequest = createGatewayHandler({ app, auth, allowedHosts, homeOrigin: `https://${HOME}`, appSignIns });
    await serve([...allowedHosts][0]!, createListener({ ...listener, allowedHosts, onRequest }) as http.Server);
  }
});
after(() => {
  for (const server of servers) server.close();
  rmSync(accounts.folder, { recursive: true, force: true });
});

type Reply = {
  status: number;
  location: string | undefined;
  body: string;
  setCookies: string[];
  headers: http.IncomingHttpHeaders;
};

/**
 * A browser with its own cookies for each name, like real ones.
 */
class PretendBrowser {
  cookies: Record<string, Map<string, string>> = {};

  setCookie(hostname: string, cookie: string): void {
    const [name, value] = cookie.split(";")[0]!.split(/=(.*)/s) as [string, string];
    this.cookies[hostname] ??= new Map();
    this.cookies[hostname].set(name, value);
  }

  get(address: string, headers: http.OutgoingHttpHeaders = {}): Promise<Reply> {
    const { hostname, pathname, search } = new URL(address);
    const cookie = [...(this.cookies[hostname] ?? [])].map(([name, value]) => `${name}=${value}`).join("; ");
    return new Promise((resolve, reject) => {
      const options = {
        host: "127.0.0.1",
        port: ports[hostname],
        path: pathname + search,
        headers: { host: hostname, cookie, "sec-fetch-mode": "navigate", ...headers },
      };
      const request = http.get(options, async (response) => {
        const body = (await response.toArray()).join("");
        const setCookies = response.headers["set-cookie"] ?? [];
        for (const line of setCookies) this.setCookie(hostname, line);
        resolve({
          status: response.statusCode!,
          location: response.headers.location,
          body,
          setCookies,
          headers: response.headers,
        });
      });
      request.on("error", reject);
    });
  }

  /**
   * Follows every redirect to the end.
   */
  async open(address: string): Promise<Reply & { address: string }> {
    for (let hops = 0; hops < 10; hops++) {
      const reply = await this.get(address);
      if (!reply.location) return { ...reply, address };
      address = new URL(reply.location, address).href;
    }
    throw new Error("It keeps redirecting.");
  }
}

async function makeSignedInBrowser(username: string): Promise<PretendBrowser> {
  const browser = new PretendBrowser();
  browser.setCookie(HOME, await signIn(username));
  return browser;
}

test("signed in at home, an app on its own name opens on the page you wanted", async () => {
  const browser = await makeSignedInBrowser("jim");
  const reply = await browser.open("https://kitchen.example.com/recipes?page=2");
  assert.deepEqual([reply.status, reply.body], [200, "app /recipes?page=2"]);
  assert.equal(reply.address, "https://kitchen.example.com/recipes?page=2", "no code left in the address");
  assert.equal(appCookies, undefined, "the app never sees home's cookies");
  assert.equal((await browser.get("https://kitchen.example.com/x")).body, "app /x", "straight in the next time");
  assert.equal((await browser.open("https://family.example.com/")).status, 200);
});

test("no cookie is ever for the whole domain", async () => {
  const browser = await makeSignedInBrowser("jim");
  const toHome = await browser.get("https://kitchen.example.com/");
  const back = await browser.get(toHome.location!);
  const entered = await browser.get(back.location!);
  const cookies = [...toHome.setCookies, ...back.setCookies, ...entered.setCookies];
  assert.ok(entered.setCookies.some((cookie) => cookie.startsWith(SESSION_COOKIE)));
  for (const cookie of cookies) {
    assert.doesNotMatch(cookie, /domain/i);
    assert.match(cookie, /HttpOnly.*Secure|Secure.*HttpOnly/);
  }
});

test("signed out: the login page comes first, and knows where to go next", async () => {
  const browser = new PretendBrowser();
  const toLogin = await browser.get((await browser.get("https://kitchen.example.com/r")).location!);
  const login = new URL(toLogin.location!, `https://${HOME}`);
  assert.equal(login.pathname, "/login");
  const next = login.searchParams.get("next")!;
  assert.match(next, /^\/open\/kitchen\?state=.*&path=%2Fr$/);
  const target = await browser.get(`https://${HOME}/api/login-target?next=${encodeURIComponent(next)}`);
  assert.equal(JSON.parse(target.body).url, next);

  browser.setCookie(HOME, await signIn("jim"));
  assert.equal((await browser.open(`https://${HOME}${next}`)).body, "app /r");
});

test("without access to the app, you don't get in", async () => {
  const browser = await makeSignedInBrowser("dani");
  const reply = await browser.open("https://kitchen.example.com/");
  assert.equal(reply.status, 403);
  assert.equal(browser.cookies["kitchen.example.com"]!.has(SESSION_COOKIE), false);
});

test("a code works once, only for its app, only in the browser that asked", async () => {
  const jim = await makeSignedInBrowser("jim");
  const getCodeAddress = async () =>
    (await jim.get((await jim.get("https://kitchen.example.com/")).location!)).location!;
  const isLetIn = (reply: Reply) => reply.setCookies.some((cookie) => cookie.startsWith(SESSION_COOKIE));

  const stolen = new PretendBrowser();
  await stolen.get("https://kitchen.example.com/");
  const refused = await stolen.get(await getCodeAddress());
  assert.deepEqual([refused.status, isLetIn(refused)], [400, false], "another browser");
  assert.equal(isLetIn(await new PretendBrowser().get(await getCodeAddress())), false, "no secret at all");

  const code = await getCodeAddress();
  const otherApp = new PretendBrowser();
  otherApp.setCookie("family.example.com", `${STATE_COOKIE}=${jim.cookies["kitchen.example.com"]!.get(STATE_COOKIE)}`);
  assert.equal(isLetIn(await otherApp.get(code.replace("kitchen.", "family."))), false, "another app");

  const good = await getCodeAddress();
  assert.equal(isLetIn(await jim.get(good)), true);
  const again = await jim.get(good);
  assert.deepEqual([isLetIn(again), again.location], [false, "https://kitchen.example.com/"], "used, but signed in");

  jim.cookies["kitchen.example.com"]!.delete(SESSION_COOKIE);
  const old = await getCodeAddress();
  mock.timers.enable({ apis: ["Date"], now: Date.now() + APP_SIGN_IN_MS + 1 });
  try {
    assert.equal(isLetIn(await jim.get(old)), false, "too old");
  } finally {
    mock.timers.reset();
  }
});

test("the page you wanted can't be another site", async () => {
  const browser = await makeSignedInBrowser("jim");
  await browser.get("https://kitchen.example.com/");
  const state = browser.cookies["kitchen.example.com"]!.get(STATE_COOKIE)!;
  for (const path of ["https://evil.example/", "//evil.example/", "/\\evil.example"]) {
    const toApp = await browser.get(`https://${HOME}/open/kitchen?${new URLSearchParams({ state, path })}`);
    assert.ok(toApp.location!.startsWith(`https://kitchen.example.com${ENTER_PATH}?code=`));
    assert.equal((await browser.get(toApp.location!)).location, "https://kitchen.example.com/", path);
  }
  assert.equal((await browser.get(`https://${HOME}/open/nothing?state=x`)).location, "/");
});

test("signing out at home, or signing in as someone else, locks the apps too", async () => {
  const browser = await makeSignedInBrowser("jim");
  await browser.open("https://kitchen.example.com/");
  const oldLogin = `${SESSION_COOKIE}=${browser.cookies["kitchen.example.com"]!.get(SESSION_COOKIE)}`;
  assert.equal((await auth.identify(oldLogin)).user, "jim");

  const headers = { host: HOME, cookie: oldLogin, "content-type": "application/json", origin: `https://${HOME}` };
  const status = await new Promise((resolve) => {
    const request = http.request({ host: "127.0.0.1", port: ports[HOME], path: "/api/login", method: "POST", headers });
    request.on("response", (response) => resolve(response.resume().statusCode));
    request.end(JSON.stringify({ username: "dani", password: PASSWORD }));
  });
  assert.equal(status, 200);
  assert.equal((await auth.identify(oldLogin)).user, null);
  assert.notEqual((await browser.get("https://kitchen.example.com/")).status, 200);
});

test("behind a proxy, http always goes to https, before anything else", async () => {
  const browser = await makeSignedInBrowser("jim");
  for (const address of [`https://${HOME}/login?next=%2F`, "https://kitchen.example.com/r"]) {
    const reply = await browser.get(address, { "x-forwarded-proto": "http" });
    assert.deepEqual([reply.status, reply.location], [308, address]);
    assert.equal(reply.setCookies.length, 0);
  }
  const elsewhere = await browser.get(`https://${HOME}/`, { "x-forwarded-proto": "http", host: "evil.example" });
  assert.equal(elsewhere.status, 403);
});

test("a proxy never keeps copies, which it would hand to people who aren't signed in", async () => {
  const browser = await makeSignedInBrowser("jim");
  await browser.open("https://kitchen.example.com/");
  for (const address of ["https://kitchen.example.com/photo.webp", `https://${HOME}/login`, `https://${HOME}/api/me`]) {
    const reply = await browser.get(address);
    assert.equal(reply.headers["cdn-cache-control"], "no-store", address);
  }
});
