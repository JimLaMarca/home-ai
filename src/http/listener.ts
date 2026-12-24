import http from "node:http";
import https from "node:https";
import net from "node:net";
import { isAllowedHost } from "./hosts.ts";
import { sendError } from "./json.ts";

export type TlsFiles = { cert: Buffer; key: Buffer };

type ListenerOptions = {
  port: number;
  allowedHosts: Set<string>;
  /**
   * null runs plain HTTP, which is only OK when nothing but this machine can connect
   */
  tls: TlsFiles | null;
  /**
   * true when our own proxy is in front, and handles HTTPS
   */
  behindProxy?: boolean;
  onRequest: http.RequestListener;
};

/**
 * How long a new connection may stay silent. Browsers sometimes open one early, and just open another if it closes.
 */
const FIRST_BYTE_TIMEOUT_MS = 10_000;

/**
 * Makes the server for one port. With a certificate it speaks HTTPS, and sends anyone who types
 * the address without https:// to the HTTPS version.
 *
 * @returns the server, not listening yet
 */
export function createListener({ port, allowedHosts, tls, behindProxy, onRequest }: ListenerOptions): net.Server {
  const sendToHttps = (request: http.IncomingMessage, response: http.ServerResponse) => {
    // Only to an allowed host, so this can't be used to bounce people to some other site.
    if (!isAllowedHost(request.headers.host, allowedHosts, port, true))
      return sendError(response, 403, "Forbidden host");
    response.writeHead(308, { location: `https://${request.headers.host}${request.url ?? "/"}` });
    response.end();
  };
  if (!tls)
    return http.createServer((request, response) => {
      // Cloudflare keeps copies of photos and scripts, and would hand them to people who aren't signed in.
      if (behindProxy) response.setHeader("cdn-cache-control", "no-store");
      const usedHttp = behindProxy && request.headers["x-forwarded-proto"] === "http";
      return usedHttp ? sendToHttps(request, response) : onRequest(request, response);
    });

  const tlsServer = https.createServer(tls, onRequest);
  const redirectServer = http.createServer(sendToHttps);

  // These two get their connections handed to them and never listen, so Node has to be told to start the timers
  // that drop a request that never finishes.
  for (const innerServer of [tlsServer, redirectServer]) innerServer.emit("listening");

  // One port, both protocols: an HTTPS connection always starts with byte 0x16 (a TLS
  // handshake), so peek at the first byte and hand the connection to the right server.
  const server = net.createServer((socket) => {
    socket.setTimeout(FIRST_BYTE_TIMEOUT_MS, () => socket.destroy());
    socket.once("data", (firstChunk) => {
      socket.setTimeout(0);
      socket.removeAllListeners("timeout");
      socket.pause();
      socket.unshift(firstChunk);
      const isTlsHandshake = firstChunk[0] === 0x16;
      (isTlsHandshake ? tlsServer : redirectServer).emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
  server.on("close", () => {
    for (const innerServer of [tlsServer, redirectServer]) innerServer.close();
  });
  return server;
}

/**
 * Starts listening.
 *
 * @throws if the port is taken or can't be opened
 */
export function listen(server: net.Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
}
