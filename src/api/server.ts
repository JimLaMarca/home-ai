// The web UI's server: plain node:http/https, no framework. Serves the built React app and the API.
//
//   GET  /api/auth                who is signed in, and is login required
//   POST /api/login               {username, password} -> sets the session cookie
//   POST /api/logout              ends this browser's session
//   POST /api/logout-everywhere   ends all of this user's sessions, on every device
//   GET  /api/status              model, tools, your current run              (login required)
//   POST /api/chat                {message} -> NDJSON stream of tool calls, then the answer  (")
//   POST /api/new                 close your current run and start a fresh one    (")
//   GET  /api/logs                run logs you may see, newest first          (")
//   GET  /api/logs/:runId         one run's events                            (")
//   GET  /ca.crt                  the local certificate authority, so devices can trust HTTPS
//   GET  anything else            the app, from client/dist (built by `npm run build`). The app
//                                 holds no data; it shows the login page until you sign in.
//
// The response shapes are defined once in ./protocol.ts and shared with the browser app.
//
// Security: this server can read your docs folder through the agent, so access is controlled.
//   - By default it listens on 127.0.0.1, so only this machine can connect. HOME_AI_HOST=0.0.0.0
//     opens it to your network, and then it refuses to start without HTTPS and an account.
//   - HTTPS (see scripts/make-cert.ts) encrypts everything between the browser and this server,
//     so passwords and session cookies can't be read off the Wi-Fi.
//   - Each person has their own account (see ./auth/), their own conversation, and sees only
//     their own run logs; admins see all of them.
//   - It only answers to known addresses (see ./hosts.ts), which stops "DNS rebinding".
//   - POSTs must be JSON. Browsers won't send a cross-site JSON POST without asking first,
//     and this server never says yes, so other sites can't drive the agent.

import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { config } from "../harness/config.ts";
import { describeError } from "../harness/logger.ts";
import { BusyError, ChatSession } from "../harness/session.ts";
import { startToolServer } from "../harness/tool-server.ts";
import { Auth, clearedSessionCookie, sessionCookie, type Identity } from "./auth/auth.ts";
import { SESSION_TTL_MS, SessionStore } from "./auth/sessions.ts";
import { UserStore } from "./auth/users.ts";
import { allowedHostnames, isAllowedHost, isLoopback, lanUrls } from "./hosts.ts";
import { listLogs, readLog, runOwner } from "./logs.ts";
import type { AuthStatus, ChatEvent, ErrorResponse, LogResponse, LogsResponse, Status } from "./protocol.ts";

const HOST = config.webHost;
const PORT = config.webPort;
const ALLOWED_HOSTS = allowedHostnames(config.webAllowedHosts);
const MAX_BODY = 64 * 1024;

function fatal(message: string): never {
  console.error(`[fatal] ${message}`);
  process.exit(1);
}

// --- Startup checks -------------------------------------------------------------------------

const users = new UserStore(path.join(config.dataDir, "users.json"));
const userCount = await users.count();

const certsGiven = process.env.HOME_AI_TLS_CERT || process.env.HOME_AI_TLS_KEY;
const certsExist = existsSync(config.tlsCertFile) && existsSync(config.tlsKeyFile);
if (config.tlsEnabled && certsGiven && !certsExist) {
  fatal(`HOME_AI_TLS_CERT / HOME_AI_TLS_KEY point at files that don't exist.`);
}
const TLS = config.tlsEnabled && certsExist;
const SCHEME = TLS ? "https" : "http";

if (!isLoopback(HOST)) {
  // Never open the agent to the network unencrypted or without accounts.
  if (!TLS) {
    fatal(
      `HOME_AI_HOST=${HOST} opens the web UI to your network, which needs HTTPS so passwords\n` +
        "        can't be read off the Wi-Fi. Run `npm run cert` once, then start again.",
    );
  }
  if (userCount === 0) {
    fatal(
      `HOME_AI_HOST=${HOST} opens the web UI to your network, which needs an account.\n` +
        "        Create one: npm run user -- add <name>",
    );
  }
}

const auth = new Auth({
  users,
  sessions: new SessionStore(path.join(config.dataDir, "sessions.json")),
  alwaysRequired: !isLoopback(HOST),
});

const DIST = path.resolve(import.meta.dirname, "../../client/dist");
const CA_FILE = path.join(config.certDir, "ca.crt");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

const tools = await startToolServer(config);

// --- Conversations: one per signed-in user ----------------------------------------------------
// Keyed by username; "" is the single shared conversation when login is off. Each is created on
// first use, so a server that nobody talks to leaves no empty run logs.

const sessions = new Map<string, ChatSession>();

function sessionFor(who: Identity): ChatSession {
  const key = who.user ?? "";
  let session = sessions.get(key);
  if (!session) {
    session = new ChatSession(tools.registry, config, who.user);
    sessions.set(key, session);
  }
  return session;
}

function newSessionFor(who: Identity): ChatSession {
  sessions.get(who.user ?? "")?.close();
  sessions.delete(who.user ?? "");
  return sessionFor(who);
}

/** Whose run logs can this person see? Their own; admins (and open local mode) see all. */
function canSee(who: Identity, owner: string | null): boolean {
  return who.admin || owner === who.user;
}

// --- Helpers ----------------------------------------------------------------------------------

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

const sendError = (res: http.ServerResponse, status: number, error: string) =>
  sendJson(res, status, { error } satisfies ErrorResponse);

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

function authStatus(who: Identity): AuthStatus {
  return { required: who.required, authenticated: !who.required || who.user !== null, user: who.user, admin: who.admin };
}

function status(session: ChatSession): Status {
  return {
    model: config.model,
    tools: tools.registry.names(),
    runId: session.runId,
    startedAt: session.startedAt.toISOString(),
    busy: session.busy,
    limits: { maxTurns: config.maxTurns, runCapMinutes: config.runCapMs / 60_000 },
  };
}

// --- Routes -----------------------------------------------------------------------------------

// POST /api/chat streams one JSON object per line as things happen, so the page can show tool
// calls live instead of staring at a spinner until the final answer.
async function chat(who: Identity, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(req);
  const message = str(body.message).trim();
  if (!message) return sendError(res, 400, "message is required");
  let session = sessionFor(who);
  if (session.busy) return sendError(res, 409, "Still working on the previous message.");

  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
  const send = (event: ChatEvent) => res.write(JSON.stringify(event) + "\n");

  if (session.ended) {
    // The last run hit its time cap; start a fresh one rather than refusing.
    const old = session.runId;
    session = newSessionFor(who);
    send({ type: "info", text: `Run ${old} reached its time cap. Started a new run.`, runId: session.runId });
  }

  try {
    const answer = await session.ask(message, {
      onToolCall: (name, args) => send({ type: "tool_call", name, args }),
      onToolResult: (name, result) =>
        send({ type: "tool_result", name, ok: result.ok, ...(result.ok ? {} : { error: result.text }) }),
    });
    send({ type: "answer", text: answer });
  } catch (err) {
    send({ type: "error", message: describeError(err), busy: err instanceof BusyError });
  }
  res.end();
}

// Serves a file from client/dist. Any path that isn't a file gets index.html, so the app can add
// its own client-side routes later. The containment check means no URL can reach a file
// outside client/dist.
async function serveApp(pathname: string, res: http.ServerResponse): Promise<void> {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  } catch {
    return sendError(res, 400, "Bad URL");
  }
  const file = path.resolve(DIST, rel);
  const target = file.startsWith(DIST + path.sep) ? file : path.join(DIST, "index.html");

  for (const candidate of [target, path.join(DIST, "index.html")]) {
    try {
      const data = await readFile(candidate);
      const ext = path.extname(candidate);
      // Vite puts a content hash in asset file names, so those can be cached forever.
      const immutable = candidate.includes(`${path.sep}assets${path.sep}`);
      res.writeHead(200, {
        "content-type": MIME[ext] ?? "application/octet-stream",
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-store",
      });
      return void res.end(data);
    } catch {
      // not a file: fall through to index.html
    }
  }
  res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
  res.end("The web app isn't built yet. Run `npm run build`, or use `npm run dev` while developing.\n");
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (!isAllowedHost(req.headers.host, ALLOWED_HOSTS, PORT)) return sendError(res, 403, "Forbidden host");

  const url = new URL(req.url ?? "/", `${SCHEME}://${req.headers.host}`);
  const route = `${req.method} ${url.pathname}`;

  if (req.method === "POST" && !req.headers["content-type"]?.startsWith("application/json")) {
    return sendError(res, 415, "POST bodies must be application/json");
  }

  // The CA certificate is public on purpose: devices download it here to trust this server.
  if (route === "GET /ca.crt" && existsSync(CA_FILE)) {
    res.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="home-ai-ca.crt"' });
    return void res.end(await readFile(CA_FILE));
  }

  // Login routes, open to everyone.
  const cookies = req.headers.cookie;
  if (route === "GET /api/auth") return sendJson(res, 200, authStatus(await auth.identify(cookies)));
  if (route === "POST /api/login") {
    const body = await readJsonBody(req);
    const ip = req.socket.remoteAddress ?? "unknown";
    const result = await auth.login(ip, str(body.username), str(body.password));
    if (!result.ok) {
      console.warn(`[auth] failed sign-in for "${str(body.username).slice(0, 40)}" from ${ip} (${result.status})`);
      if (result.retryAfterSec) res.setHeader("retry-after", String(result.retryAfterSec));
      return sendError(res, result.status, result.error);
    }
    console.log(`[auth] ${result.user} signed in from ${ip}`);
    res.setHeader("set-cookie", sessionCookie(result.token, TLS, SESSION_TTL_MS / 1000));
    const user = await users.get(result.user);
    return sendJson(res, 200, { required: true, authenticated: true, user: result.user, admin: user?.admin ?? false } satisfies AuthStatus);
  }
  if (route === "POST /api/logout") {
    auth.logout(cookies);
    res.setHeader("set-cookie", clearedSessionCookie(TLS));
    return sendJson(res, 200, { required: await auth.required(), authenticated: false, user: null, admin: false } satisfies AuthStatus);
  }

  // Everything else under /api needs a signed-in user (when login is required).
  const who = await auth.identify(cookies);
  if (url.pathname.startsWith("/api/") && who.required && !who.user) return sendError(res, 401, "Not signed in");

  if (route === "POST /api/logout-everywhere") {
    if (who.user) {
      await auth.logoutEverywhere(who.user);
      console.log(`[auth] ${who.user} signed out everywhere`);
    }
    res.setHeader("set-cookie", clearedSessionCookie(TLS));
    return sendJson(res, 200, { required: who.required, authenticated: false, user: null, admin: false } satisfies AuthStatus);
  }
  if (route === "GET /api/status") return sendJson(res, 200, status(sessionFor(who)));
  if (route === "POST /api/chat") return chat(who, req, res);
  if (route === "POST /api/new") {
    if (sessionFor(who).busy) return sendError(res, 409, "Still working on the previous message.");
    return sendJson(res, 200, status(newSessionFor(who)));
  }
  if (route === "GET /api/logs") {
    const logs = (await listLogs(config.logDir)).filter((l) => canSee(who, l.user));
    return sendJson(res, 200, { current: sessionFor(who).runId, logs } satisfies LogsResponse);
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/logs/")) {
    const runId = decodeURIComponent(url.pathname.slice("/api/logs/".length));
    const events = await readLog(config.logDir, runId);
    // Someone else's log answers exactly like a missing one, so IDs reveal nothing.
    if (!events || !canSee(who, runOwner(events))) return sendError(res, 404, "No such log");
    return sendJson(res, 200, { runId, current: runId === sessionFor(who).runId, events } satisfies LogResponse);
  }
  if (url.pathname.startsWith("/api/")) return sendError(res, 404, "Not found");
  if (req.method === "GET") return serveApp(url.pathname, res);
  sendError(res, 405, "Method not allowed");
}

// --- Listening --------------------------------------------------------------------------------

const app = (req: http.IncomingMessage, res: http.ServerResponse) => {
  handle(req, res).catch((err) => {
    if (res.headersSent) return void res.end();
    sendError(res, 500, describeError(err));
  });
};

// Plain-HTTP visitors (old bookmarks, typing the address without https://) get redirected.
// Only to an allowed host, so this can't be used to bounce people to another site.
const redirect = (req: http.IncomingMessage, res: http.ServerResponse) => {
  if (!isAllowedHost(req.headers.host, ALLOWED_HOSTS, PORT)) return sendError(res, 403, "Forbidden host");
  res.writeHead(308, { location: `https://${req.headers.host}${req.url ?? "/"}` });
  res.end();
};

let server: net.Server;
if (TLS) {
  const tlsServer = https.createServer({ cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) }, app);
  const redirectServer = http.createServer(redirect);
  // One port, both protocols: an HTTPS connection always starts with byte 0x16 (a TLS
  // handshake), so peek at the first byte and hand the connection to the right server.
  server = net.createServer((socket) => {
    socket.once("data", (first) => {
      socket.pause();
      socket.unshift(first);
      (first[0] === 0x16 ? tlsServer : redirectServer).emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
} else {
  server = http.createServer(app);
}

try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, HOST, resolve);
  });
} catch (err) {
  const inUse = (err as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(
    inUse
      ? `[fatal] port ${PORT} is already in use. Is the web UI already running? Or set HOME_AI_PORT.`
      : `[fatal] could not start the web server: ${describeError(err)}`,
  );
  await tools.close();
  process.exit(1);
}

console.log(`home-ai · ${SCHEME}://localhost:${PORT}`);
if (!isLoopback(HOST)) console.log(`  on your network: ${lanUrls(PORT, SCHEME).join("  ")}`);
const loginRequired = await auth.required();
console.log(`  login: ${loginRequired ? `required · ${userCount} account${userCount === 1 ? "" : "s"}` : "off (local only, no accounts)"}`);
if (TLS) console.log(`  HTTPS on · new devices: install ${SCHEME}://<this address>:${PORT}/ca.crt once`);
console.log(`  model ${config.model} · tools: ${tools.registry.names().join(", ")}`);

async function shutdown(): Promise<void> {
  for (const s of sessions.values()) s.close();
  server.close();
  await tools.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
