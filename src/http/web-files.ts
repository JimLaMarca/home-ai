import { readFile } from "node:fs/promises";
import path from "node:path";
import { RequestError } from "./request-error.ts";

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
 * Reads a file from a built web app. Any path that isn't a file gets index.html, so the web app
 * can have its own routes. The containment check means no URL can reach a file outside the folder.
 *
 * @param folder the built app, like dist/ai
 * @param pathname the path inside that app, like "/assets/index-abc123.js"
 */
export async function readWebFile(folder: string, pathname: string): Promise<Response> {
  const indexFile = path.join(folder, "index.html");
  const requestedFile = path.resolve(folder, decodePath(pathname).replace(/^\/+/, "") || "index.html");
  const isInsideFolder = requestedFile.startsWith(folder + path.sep);

  for (const candidate of isInsideFolder ? [requestedFile, indexFile] : [indexFile]) {
    try {
      const data = await readFile(candidate);
      // Vite puts a content hash in asset file names, so those can be cached forever.
      const neverChanges = candidate.startsWith(path.join(folder, "assets") + path.sep);
      return new Response(new Uint8Array(data), {
        headers: {
          "content-type": CONTENT_TYPES[path.extname(candidate)] ?? "application/octet-stream",
          "cache-control": neverChanges ? "public, max-age=31536000, immutable" : "no-store",
        },
      });
    } catch {
      // not a file: fall through to index.html
    }
  }
  return new Response("The web app isn't built yet. Run `npm run build`, or use `npm run dev` while developing.\n", {
    status: 503,
  });
}

function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    throw new RequestError("Bad URL");
  }
}
