import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, mock, test } from "node:test";
import { createListener, listen } from "../../src/http/listener.ts";

const folder = mkdtempSync(path.join(os.tmpdir(), "home-ai-listener-"));
let server: net.Server;
let port = 0;

before(async () => {
  const [keyFile, certFile] = [path.join(folder, "key.pem"), path.join(folder, "cert.pem")];
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost"].concat([
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ]),
    { stdio: "ignore" },
  );
  port = await findFreePort();
  server = createListener({
    port,
    allowedHosts: new Set(["localhost"]),
    tls: { key: readFileSync(keyFile), cert: readFileSync(certFile) },
    onRequest: (_request, response) => response.end("over HTTPS"),
  });
  await listen(server, port, "127.0.0.1");
});
after(() => {
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

async function findFreePort(): Promise<number> {
  const finder = net.createServer();
  await listen(finder, 0, "127.0.0.1");
  const { port: freePort } = finder.address() as net.AddressInfo;
  await new Promise((resolve) => finder.close(resolve));
  return freePort;
}

/**
 * Sends a plain HTTP request to the HTTPS port, like when someone leaves out the https://.
 */
async function sendPlain(host: string): Promise<string> {
  const socket = net.connect(port, "127.0.0.1");
  socket.end(`GET /ai/ HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
  let reply = "";
  for await (const chunk of socket) reply += String(chunk);
  return reply;
}

test("HTTPS works, and plain HTTP on the same port gets sent there", async () => {
  const body = await new Promise((resolve, reject) => {
    const options = { host: "127.0.0.1", port, rejectUnauthorized: false, agent: false };
    https.get(options, (response) => response.on("data", (data) => resolve(String(data)))).on("error", reject);
  });
  assert.equal(body, "over HTTPS");
  assert.match(
    await sendPlain(`localhost:${port}`),
    new RegExp(`308[\\s\\S]*location: https://localhost:${port}/ai/`, "i"),
  );
  assert.match(await sendPlain("evil.example"), /403/);
});

test("a connection that never says anything gets closed", async () => {
  const setTimer = mock.method(net.Socket.prototype, "setTimeout");
  const accepted = new Promise((resolve) => server.once("connection", resolve));
  const socket = net.connect(port, "127.0.0.1").on("error", () => {});
  await accepted;
  const [milliseconds, close] = setTimer.mock.calls[0]!.arguments as [number, () => void];
  setTimer.mock.restore();
  assert.equal(milliseconds, 10_000);
  const closed = new Promise((resolve) => socket.once("close", resolve));
  close();
  await closed;
});
