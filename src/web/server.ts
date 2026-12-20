// The web UI's server: plain node:http, no framework. Serves the built React app and the API.
//
//   GET  /api/auth         is login required, and is this browser logged in
//   POST /api/login        {password} -> sets the session cookie
//   POST /api/logout       ends the session
//   GET  /api/status       model, tools, current run                      (login required)
//   POST /api/chat         {message} -> NDJSON stream of tool calls, then the answer  (")
//   POST /api/new          close the current run and start a fresh one    (")
//   GET  /api/logs         every run log, newest first                    (")
//   GET  /api/logs/:runId  one run's events                               (")
//   GET  anything else     the app, from web/dist (built by `npm run build`). The app holds no
//                          data; it shows the login page until you sign in.
//
// The response shapes are defined once in ./protocol.ts and shared with the browser app.
//
// Security: this server can read your docs folder through the agent, so access is controlled.
//   - By default it listens on 127.0.0.1, so only this machine can connect. HOME_AI_HOST=0.0.0.0
//     opens it to your network, and then it refuses to start without HOME_AI_PASSWORD.
//   - With a password set, every API call needs a logged-in session (see ./auth.ts).
//   - It only answers to known addresses (see ./hosts.ts), which stops "DNS rebinding".
//   - POSTs must be JSON. Browsers won't send a cross-site JSON POST without asking first,
//     and this server never says yes, so other sites can't drive the agent.

import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { config } from "../harness/config.ts";
import { describeError } from "../harness/logger.ts";
import { BusyError, ChatSession } from "../harness/session.ts";
import { startToolServer } from "../harness/tool-server.ts";
import { Auth, clearedSessionCookie, sessionCookie } from "./auth.ts";
import { allowedHostnames, isAllowedHost, isLoopback, lanUrls } from "./hosts.ts";
import { listLogs, readLog } from "./logs.ts";
import type { AuthStatus, ChatEvent, ErrorResponse, LogResponse, LogsResponse, Status } from "./protocol.ts";

const HOST = config.webHost;
const PORT = config.webPort;
const ALLOWED_HOSTS = allowedHostnames(config.webAllowedHosts);
const MAX_BODY = 64 * 1024;

// Never open the agent to the network without a password.
if (!isLoopback(HOST) && !config.webPassword) {
  console.error(
    `[fatal] HOME_AI_HOST=${HOST} opens the web UI to your network, which needs a password.\n` +
      "        Set HOME_AI_PASSWORD (for example in .env), or leave HOME_AI_HOST unset for local-only.",
  );
  process.exit(1);
}
if (config.webPassword && config.webPassword.length < 12) {
  console.warn("[warn] HOME_AI_PASSWORD is short; a passphrase of 12+ characters is much harder to guess.");
}
const auth = new Auth(config.webPassword);

const DIST = path.resolve(import.meta.dirname, "../../web/dist");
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
// Set once the port is ours (see the bottom of the file), so a failed start leaves no empty log.
let session!: ChatSession;

function newSession(): void {
  session.close();
  session = new ChatSession(tools.registry, config);
}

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

function status(): Status {
  return {
    model: config.model,
    tools: tools.registry.names(),
    runId: session.runId,
    startedAt: session.startedAt.toISOString(),
    busy: session.busy,
    limits: { maxTurns: config.maxTurns, runCapMinutes: config.runCapMs / 60_000 },
  };
}

// POST /api/chat streams one JSON object per line as things happen, so the page can show tool
// calls live instead of staring at a spinner until the final answer.
async function chat(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(req);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return sendError(res, 400, "message is required");
  if (session.busy) return sendError(res, 409, "Still working on the previous message.");

  res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
  const send = (event: ChatEvent) => res.write(JSON.stringify(event) + "\n");

  if (session.ended) {
    // The last run hit its time cap; start a fresh one rather than refusing.
    const old = session.runId;
    newSession();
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

// Serves a file from web/dist. Any path that isn't a file gets index.html, so the app can add
// its own client-side routes later. The containment check means no URL can reach a file
// outside web/dist.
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

  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  const route = `${req.method} ${url.pathname}`;

  if (req.method === "POST" && !req.headers["content-type"]?.startsWith("application/json")) {
    return sendError(res, 415, "POST bodies must be application/json");
  }

  // Login routes, open to everyone.
  const cookies = req.headers.cookie;
  if (route === "GET /api/auth") {
    return sendJson(res, 200, { required: auth.required, authenticated: auth.isAuthenticated(cookies) } satisfies AuthStatus);
  }
  if (route === "POST /api/login") {
    const body = await readJsonBody(req);
    const ip = req.socket.remoteAddress ?? "unknown";
    const result = auth.attemptLogin(ip, typeof body.password === "string" ? body.password : "");
    if (!result.ok) {
      console.warn(`[auth] failed login from ${ip} (${result.status})`);
      if (result.retryAfterSec) res.setHeader("retry-after", String(result.retryAfterSec));
      return sendError(res, result.status, result.error);
    }
    console.log(`[auth] login from ${ip}`);
    res.setHeader("set-cookie", sessionCookie(result.token));
    return sendJson(res, 200, { required: true, authenticated: true } satisfies AuthStatus);
  }
  if (route === "POST /api/logout") {
    auth.logout(cookies);
    res.setHeader("set-cookie", clearedSessionCookie());
    return sendJson(res, 200, { required: auth.required, authenticated: false } satisfies AuthStatus);
  }

  // Everything else under /api needs a logged-in session (when a password is set).
  if (url.pathname.startsWith("/api/") && !auth.isAuthenticated(cookies)) {
    return sendError(res, 401, "Not logged in");
  }

  if (route === "GET /api/status") return sendJson(res, 200, status());
  if (route === "POST /api/chat") return chat(req, res);
  if (route === "POST /api/new") {
    if (session.busy) return sendError(res, 409, "Still working on the previous message.");
    newSession();
    return sendJson(res, 200, status());
  }
  if (route === "GET /api/logs") {
    const logs = await listLogs(config.logDir);
    return sendJson(res, 200, { current: session.runId, logs } satisfies LogsResponse);
  }
  if (req.method === "GET" && url.pathname.startsWith("/api/logs/")) {
    const runId = decodeURIComponent(url.pathname.slice("/api/logs/".length));
    const events = await readLog(config.logDir, runId);
    if (!events) return sendError(res, 404, "No such log");
    return sendJson(res, 200, { runId, current: runId === session.runId, events } satisfies LogResponse);
  }
  if (url.pathname.startsWith("/api/")) return sendError(res, 404, "Not found");
  if (req.method === "GET") return serveApp(url.pathname, res);
  sendError(res, 405, "Method not allowed");
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (res.headersSent) return void res.end();
    sendError(res, 500, describeError(err));
  });
});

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

session = new ChatSession(tools.registry, config);
console.log(`home-ai · http://localhost:${PORT}`);
if (!isLoopback(HOST)) {
  console.log(`  on your network: ${lanUrls(PORT).join("  ")}`);
}
console.log(`  login: ${auth.required ? "required" : "off (local only)"}`);
console.log(`  model ${config.model} · tools: ${tools.registry.names().join(", ")} · run ${session.runId}`);

async function shutdown(): Promise<void> {
  session.close();
  server.close();
  await tools.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
