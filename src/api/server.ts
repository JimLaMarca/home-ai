// The web UI's server: plain node:http/https, no framework. Serves the built React app and the API.
//
//   GET  /api/auth                requester is signed in, and is login required
//   POST /api/login               {username, password} -> sets the session cookie
//   POST /api/logout              ends this browser's session
//   POST /api/logout-everywhere   ends all of this user's sessions, on every device
//   GET  /api/status              model, tools, your current run              (login required)
//   POST /api/chat                {message} -> NDJSON stream of tool calls, then the answer  (")
//   POST /api/approve             {id, decision} -> answers a tool call waiting for your OK  (")
//   POST /api/new                 close your current run and start a fresh one    (")
//   GET  /api/logs                run logs you may see, newest first          (")
//   GET  /api/changes             changes you approved (admins: everyone's), newest first  (")
//   GET  /api/logs/:runId         one run's events                            (")
//   DELETE /api/logs/:runId       delete a finished run's log, for good       (")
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
//   - POSTs must be JSON. Browsers won't send a cross-site JSON POST (or any DELETE) without
//     asking first, and this server never says yes, so other sites can't drive the agent.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { config } from "../harness/config.ts";
import { startLogCleanup } from "../harness/log-cleanup.ts";
import { describeError } from "../harness/logger.ts";
import { BusyError, ChatSession, type ApprovalDecision } from "../harness/session.ts";
import { startToolServer } from "../harness/tool-server.ts";
import { Auth, buildClearedSessionCookie, buildSessionCookie, type Identity } from "./auth/auth.ts";
import { SESSION_TTL_MS, SessionStore } from "./auth/sessions.ts";
import { UserStore } from "./auth/users.ts";
import { getAllowedHostnames, getNetworkUrls, isAllowedHost, isLoopback } from "./hosts.ts";
import { deleteLog, getRunOwner, listChanges, listLogs, mightStillBeRunning, readLog, summarizeLog } from "./logs.ts";
import type { ApprovalOutcome, AuthStatus, ChangesResponse, ChatEvent, ErrorResponse, LogResponse, LogsResponse, Status } from "./protocol.ts";

const HOST = config.webHost;
const PORT = config.webPort;
const ALLOWED_HOSTS = getAllowedHostnames(config.webAllowedHosts);
const MAX_BODY = 64 * 1024;

/**
 * Prints a startup problem and stops the server.
 */
function exitWithError(message: string): never {
  console.error(`[fatal] ${message}`);
  process.exit(1);
}

// --- Startup checks -------------------------------------------------------------------------

const users = new UserStore(path.join(config.dataDir, "users.json"));
const userCount = await users.count();

const certsGiven = process.env.HOME_AI_TLS_CERT || process.env.HOME_AI_TLS_KEY;
const certsExist = existsSync(config.tlsCertFile) && existsSync(config.tlsKeyFile);
if (config.tlsEnabled && certsGiven && !certsExist) {
  exitWithError(`HOME_AI_TLS_CERT / HOME_AI_TLS_KEY point at files that don't exist.`);
}
const TLS = config.tlsEnabled && certsExist;
const SCHEME = TLS ? "https" : "http";

if (!isLoopback(HOST)) {
  // Never open the agent to the network unencrypted or without accounts.
  if (!TLS) {
    exitWithError(
      `HOME_AI_HOST=${HOST} opens the web UI to your network, which needs HTTPS so passwords\n` +
        "        can't be read off the Wi-Fi. Run `npm run cert` once, then start again.",
    );
  }
  if (userCount === 0) {
    exitWithError(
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

/**
 * Each user's conversation, keyed by username ("" is the one shared conversation when login is
 * off). Each one is created on first use, so a server nobody talks to leaves no empty run logs.
 */
const sessions = new Map<string, ChatSession>();

/**
 * Gets this person's conversation, starting one if they don't have one yet.
 */
function getSessionFor(requester: Identity): ChatSession {
  const sessionKey = requester.user ?? "";
  let session = sessions.get(sessionKey);
  if (!session) {
    session = new ChatSession(tools.registry, config, requester.user);
    sessions.set(sessionKey, session);
  }
  return session;
}

/**
 * Closes this person's conversation (ending its run log) and starts a fresh one.
 */
function startNewSessionFor(requester: Identity): ChatSession {
  const sessionKey = requester.user ?? "";
  sessions.get(sessionKey)?.close();
  sessions.delete(sessionKey);
  return getSessionFor(requester);
}

// --- Approvals: tool calls waiting for someone's OK -------------------------------------------

/**
 * Tool calls waiting for an answer, by a random ID that only goes to the person's own chat
 * stream. Only that person can answer it (see POST /api/approve), never the model.
 */
const pendingApprovals = new Map<string, { sessionKey: string; answer: (decision: ApprovalDecision) => void }>();

const DECISIONS: ApprovalDecision[] = ["approve", "allow_for_chat", "decline"];

/**
 * Sends an approval request down the chat stream and waits for the person to answer it. Closing
 * the page, the wait timing out, or the run ending all count as declined.
 *
 * @param sendEvent writes to this person's chat stream
 * @param response the chat stream, to notice the page going away
 * @param signal aborted when the wait is over (timeout or run end)
 * @returns the person's decision
 */
function waitForApproval(
  requester: Identity,
  request: { name: string; args: Record<string, unknown>; description: string },
  sendEvent: (event: ChatEvent) => void,
  response: http.ServerResponse,
  signal: AbortSignal,
): Promise<ApprovalDecision> {
  const id = randomUUID();
  return new Promise((resolve) => {
    const finish = (decision: ApprovalDecision, outcome: ApprovalOutcome) => {
      if (!pendingApprovals.delete(id)) return; // already answered
      signal.removeEventListener("abort", onGiveUp);
      response.off("close", onGiveUp);
      if (!response.writableEnded) sendEvent({ type: "approval_result", id, outcome });
      resolve(decision);
    };
    const onGiveUp = () => finish("decline", "no_answer");
    pendingApprovals.set(id, {
      sessionKey: requester.user ?? "",
      answer: (decision) => finish(decision, decision === "approve" ? "approved" : decision === "allow_for_chat" ? "allowed_for_chat" : "declined"),
    });
    signal.addEventListener("abort", onGiveUp, { once: true });
    response.once("close", onGiveUp);
    sendEvent({ type: "approval_request", id, ...request });
  });
}

/**
 * People see their own run logs. Admins (and open local mode) see everyone's.
 *
 * @param runOwner the run's username, or null for terminal and local runs
 */
function canSeeRun(requester: Identity, runOwner: string | null): boolean {
  return requester.admin || runOwner === requester.user;
}

/**
 * People can delete the runs they can see (their own; admins any), but never one that's still
 * running: its conversation would keep writing and bring the file back half empty.
 */
function canDeleteRun(requester: Identity, run: { runId: string; user: string | null; ended: boolean; lastAt: string | null }): boolean {
  if (!canSeeRun(requester, run.user)) return false;
  const isOpenConversation = [...sessions.values()].some((session) => session.runId === run.runId);
  return !isOpenConversation && !mightStillBeRunning(run, Date.now(), config.runCapMs);
}

// --- Helpers ----------------------------------------------------------------------------------

function sendJson(response: http.ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

const sendError = (response: http.ServerResponse, status: number, error: string) =>
  sendJson(response, status, { error } satisfies ErrorResponse);

/**
 * Reads a request's JSON body (up to 64 KB). Anything that isn't a JSON object comes back as {}.
 *
 * @returns the parsed body
 * @throws if the body is over 64 KB or isn't valid JSON (the request handler turns that into a 500)
 */
async function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("Request body too large");
    chunks.push(chunk as Buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
}

/**
 * The value if it's a string, otherwise "". For reading fields out of request bodies.
 */
function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function buildAuthStatus(requester: Identity): AuthStatus {
  const authenticated = !requester.required || requester.user !== null;
  return { required: requester.required, authenticated, user: requester.user, admin: requester.admin };
}

function buildStatus(session: ChatSession): Status {
  return {
    model: config.model,
    tools: tools.registry.listToolNames(),
    runId: session.runId,
    startedAt: session.startedAt.toISOString(),
    busy: session.busy,
    limits: { maxTurns: config.maxTurns, runCapMinutes: config.runCapMs / 60_000 },
  };
}

// --- Routes -----------------------------------------------------------------------------------

/**
 * POST /api/chat. Streams one JSON object per line as things happen, so the page can show tool
 * calls live instead of a spinner until the final answer.
 *
 * @param requester who's asking; their own conversation gets the message
 */
async function handleChat(requester: Identity, request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  const body = await readJsonBody(request);
  const message = asString(body.message).trim();
  if (!message) return sendError(response, 400, "message is required");
  let session = getSessionFor(requester);
  if (session.busy) return sendError(response, 409, "Still working on the previous message.");

  response.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
  const sendEvent = (event: ChatEvent) => response.write(JSON.stringify(event) + "\n");

  if (session.ended) {
    // The last run hit its time cap; start a fresh one rather than refusing.
    const old = session.runId;
    session = startNewSessionFor(requester);
    sendEvent({ type: "info", text: `Run ${old} reached its time cap. Started a new run.`, runId: session.runId });
  }

  try {
    const answer = await session.ask(message, {
      onToolCall: (name, args) => sendEvent({ type: "tool_call", name, args }),
      onToolResult: (name, result) =>
        sendEvent({
          type: "tool_result",
          name,
          ok: result.ok,
          ...(result.declined ? { declined: true } : {}),
          ...(result.ok ? {} : { error: result.text }),
        }),
      onApprovalNeeded: (request, signal) => waitForApproval(requester, request, sendEvent, response, signal),
    });
    sendEvent({ type: "answer", text: answer });
  } catch (error) {
    sendEvent({ type: "error", message: describeError(error), busy: error instanceof BusyError });
  }
  response.end();
}

/**
 * Serves a file from client/dist. Any path that isn't a file gets index.html, so the app can add
 * its own routes later. The containment check means no URL can reach a file outside client/dist.
 *
 * @param pathname the URL path, like "/assets/index-abc123.js"
 */
async function serveAppFile(pathname: string, response: http.ServerResponse): Promise<void> {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  } catch {
    return sendError(response, 400, "Bad URL");
  }
  const file = path.resolve(DIST, rel);
  const target = file.startsWith(DIST + path.sep) ? file : path.join(DIST, "index.html");

  for (const candidate of [target, path.join(DIST, "index.html")]) {
    try {
      const data = await readFile(candidate);
      const ext = path.extname(candidate);
      // Vite puts a content hash in asset file names, so those can be cached forever.
      const immutable = candidate.includes(`${path.sep}assets${path.sep}`);
      response.writeHead(200, {
        "content-type": MIME[ext] ?? "application/octet-stream",
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-store",
      });
      return void response.end(data);
    } catch {
      // not a file: fall through to index.html
    }
  }
  response.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
  response.end("The web app isn't built yet. Run `npm run build`, or use `npm run dev` while developing.\n");
}

/**
 * Routes one request. See the route list at the top of this file.
 */
async function handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
  if (!isAllowedHost(request.headers.host, ALLOWED_HOSTS, PORT)) return sendError(response, 403, "Forbidden host");

  const url = new URL(request.url ?? "/", `${SCHEME}://${request.headers.host}`);
  const route = `${request.method} ${url.pathname}`;

  if (request.method === "POST" && !request.headers["content-type"]?.startsWith("application/json")) {
    return sendError(response, 415, "POST bodies must be application/json");
  }

  // The CA certificate is public on purpose: devices download it here to trust this server.
  if (route === "GET /ca.crt" && existsSync(CA_FILE)) {
    response.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="home-ai-ca.crt"' });
    return void response.end(await readFile(CA_FILE));
  }

  // Login routes, open to everyone.
  const cookies = request.headers.cookie;
  if (route === "GET /api/auth") return sendJson(response, 200, buildAuthStatus(await auth.identify(cookies)));
  if (route === "POST /api/login") {
    const body = await readJsonBody(request);
    const ip = request.socket.remoteAddress ?? "unknown";
    const result = await auth.login(ip, asString(body.username), asString(body.password));
    if (!result.ok) {
      console.warn(`[auth] failed sign-in for "${asString(body.username).slice(0, 40)}" from ${ip} (${result.status})`);
      if (result.retryAfterSec) response.setHeader("retry-after", String(result.retryAfterSec));
      return sendError(response, result.status, result.error);
    }
    console.log(`[auth] ${result.user} signed in from ${ip}`);
    response.setHeader("set-cookie", buildSessionCookie(result.token, TLS, SESSION_TTL_MS / 1000));
    const user = await users.get(result.user);
    return sendJson(response, 200, { required: true, authenticated: true, user: result.user, admin: user?.admin ?? false } satisfies AuthStatus);
  }
  if (route === "POST /api/logout") {
    auth.logout(cookies);
    response.setHeader("set-cookie", buildClearedSessionCookie(TLS));
    return sendJson(response, 200, { required: await auth.required(), authenticated: false, user: null, admin: false } satisfies AuthStatus);
  }

  // Everything else under /api needs a signed-in user (when login is required).
  const requester = await auth.identify(cookies);
  if (url.pathname.startsWith("/api/") && requester.required && !requester.user) return sendError(response, 401, "Not signed in");

  if (route === "POST /api/logout-everywhere") {
    if (requester.user) {
      await auth.logoutEverywhere(requester.user);
      console.log(`[auth] ${requester.user} signed out everywhere`);
    }
    response.setHeader("set-cookie", buildClearedSessionCookie(TLS));
    return sendJson(response, 200, { required: requester.required, authenticated: false, user: null, admin: false } satisfies AuthStatus);
  }
  if (route === "GET /api/status") return sendJson(response, 200, buildStatus(getSessionFor(requester)));
  if (route === "POST /api/chat") return handleChat(requester, request, response);
  if (route === "POST /api/approve") {
    const body = await readJsonBody(request);
    const pending = pendingApprovals.get(asString(body.id));
    const decision = asString(body.decision) as ApprovalDecision;
    // Someone else's approval answers exactly like a missing one.
    if (!pending || pending.sessionKey !== (requester.user ?? "")) return sendError(response, 404, "Nothing is waiting for that approval.");
    if (!DECISIONS.includes(decision)) return sendError(response, 400, "decision must be approve, allow_for_chat or decline");
    pending.answer(decision);
    return sendJson(response, 200, { ok: true });
  }
  if (route === "POST /api/new") {
    if (getSessionFor(requester).busy) return sendError(response, 409, "Still working on the previous message.");
    return sendJson(response, 200, buildStatus(startNewSessionFor(requester)));
  }
  if (route === "GET /api/changes") {
    const changes = (await listChanges(config.logDir)).filter((change) => canSeeRun(requester, change.user));
    return sendJson(response, 200, { changes } satisfies ChangesResponse);
  }
  if (route === "GET /api/logs") {
    const logs = (await listLogs(config.logDir))
      .filter((logSummary) => canSeeRun(requester, logSummary.user))
      .map((logSummary) => ({ ...logSummary, canDelete: canDeleteRun(requester, logSummary) }));
    return sendJson(response, 200, { current: getSessionFor(requester).runId, logs } satisfies LogsResponse);
  }
  if (request.method === "GET" && url.pathname.startsWith("/api/logs/")) {
    const runId = decodeURIComponent(url.pathname.slice("/api/logs/".length));
    const events = await readLog(config.logDir, runId);
    // Someone else's log answers exactly like a missing one, so IDs reveal nothing.
    if (!events || !canSeeRun(requester, getRunOwner(events))) return sendError(response, 404, "No such log");
    return sendJson(response, 200, { runId, current: runId === getSessionFor(requester).runId, events } satisfies LogResponse);
  }
  if (request.method === "DELETE" && url.pathname.startsWith("/api/logs/")) {
    const runId = decodeURIComponent(url.pathname.slice("/api/logs/".length));
    const events = await readLog(config.logDir, runId);
    const summary = events && summarizeLog(runId, events);
    if (!summary || !canSeeRun(requester, summary.user)) return sendError(response, 404, "No such log");
    if (!canDeleteRun(requester, summary)) return sendError(response, 409, "That run is still going. Start a new chat first, then delete it.");
    if (!(await deleteLog(config.logDir, runId))) return sendError(response, 404, "No such log");
    console.log(`[logs] ${requester.user ?? "local"} deleted run ${runId}${summary.user !== requester.user ? ` (owner: ${summary.user ?? "terminal / local"})` : ""}`);
    return sendJson(response, 200, { deleted: runId });
  }
  if (url.pathname.startsWith("/api/")) return sendError(response, 404, "Not found");
  if (request.method === "GET") return serveAppFile(url.pathname, response);
  sendError(response, 405, "Method not allowed");
}

// --- Listening --------------------------------------------------------------------------------

/**
 * The HTTPS (or local HTTP) handler. Any unexpected error becomes a 500 instead of crashing the
 * server.
 */
function handleAppRequest(request: http.IncomingMessage, response: http.ServerResponse): void {
  handleRequest(request, response).catch((error) => {
    if (response.headersSent) return void response.end();
    sendError(response, 500, describeError(error));
  });
}

/**
 * Sends plain-HTTP visitors (old bookmarks, or typing the address without https://) to HTTPS.
 * Only to an allowed host, so this can't be used to bounce people to some other site.
 */
function redirectToHttps(request: http.IncomingMessage, response: http.ServerResponse): void {
  if (!isAllowedHost(request.headers.host, ALLOWED_HOSTS, PORT)) return sendError(response, 403, "Forbidden host");
  response.writeHead(308, { location: `https://${request.headers.host}${request.url ?? "/"}` });
  response.end();
}

let server: net.Server;
if (TLS) {
  const tlsServer = https.createServer({ cert: readFileSync(config.tlsCertFile), key: readFileSync(config.tlsKeyFile) }, handleAppRequest);
  const redirectServer = http.createServer(redirectToHttps);
  // One port, both protocols: an HTTPS connection always starts with byte 0x16 (a TLS
  // handshake), so peek at the first byte and hand the connection to the right server.
  server = net.createServer((socket) => {
    socket.once("data", (firstChunk) => {
      socket.pause();
      socket.unshift(firstChunk);
      const isTlsHandshake = firstChunk[0] === 0x16;
      (isTlsHandshake ? tlsServer : redirectServer).emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
} else {
  server = http.createServer(handleAppRequest);
}

try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, HOST, resolve);
  });
} catch (error) {
  const portInUse = (error as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(
    portInUse
      ? `[fatal] port ${PORT} is already in use. Is the web UI already running? Or set HOME_AI_PORT.`
      : `[fatal] could not start the web server: ${describeError(error)}`,
  );
  await tools.close();
  process.exit(1);
}

console.log(`home-ai · ${SCHEME}://localhost:${PORT}`);
if (!isLoopback(HOST)) console.log(`  on your network: ${getNetworkUrls(PORT, SCHEME).join("  ")}`);
const loginRequired = await auth.required();
console.log(`  login: ${loginRequired ? `required · ${userCount} account${userCount === 1 ? "" : "s"}` : "off (local only, no accounts)"}`);
if (TLS) console.log(`  HTTPS on · new devices: install ${SCHEME}://<this address>:${PORT}/ca.crt once`);
console.log(`  model ${config.model} · tools: ${tools.registry.listToolNames().join(", ")}`);

startLogCleanup(config.logDir, config.logKeepDays);

/**
 * Closes every conversation (so their logs get a run_end line), the server, and the tool server.
 */
async function shutdown(): Promise<void> {
  for (const session of sessions.values()) session.close();
  server.close();
  await tools.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
