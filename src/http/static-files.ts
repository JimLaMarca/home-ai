import { readFile } from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { sendError } from "./json.ts";

const CONTENT_TYPES: Record<string, string> = {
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

/**
 * Serves a file from a built web app. Any path that isn't a file gets index.html, so the web app
 * can have its own routes. The containment check means no URL can reach a file outside the folder.
 *
 * @param folder the built app, like dist/ai
 * @param pathname the path inside that app, like "/assets/index-abc123.js"
 */
export async function serveWebApp(folder: string, pathname: string, response: http.ServerResponse): Promise<void> {
  let relativePath: string;
  try {
    relativePath = decodeURIComponent(pathname).replace(/^\/+/, "") || "index.html";
  } catch {
    return sendError(response, 400, "Bad URL");
  }
  const indexFile = path.join(folder, "index.html");
  const requestedFile = path.resolve(folder, relativePath);
  const isInsideFolder = requestedFile.startsWith(folder + path.sep);

  for (const candidate of isInsideFolder ? [requestedFile, indexFile] : [indexFile]) {
    try {
      const data = await readFile(candidate);
      // Vite puts a content hash in asset file names, so those can be cached forever.
      const neverChanges = candidate.startsWith(path.join(folder, "assets") + path.sep);
      response.writeHead(200, {
        "content-type": CONTENT_TYPES[path.extname(candidate)] ?? "application/octet-stream",
        "cache-control": neverChanges ? "public, max-age=31536000, immutable" : "no-store",
      });
      return void response.end(data);
    } catch {
      // not a file: fall through to index.html
    }
  }
  response.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
  response.end("The web app isn't built yet. Run `npm run build`, or use `npm run dev` while developing.\n");
}
