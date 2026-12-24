import { Worker } from "node:worker_threads";
import { AxiosError } from "axios";
import { z } from "zod";
import { downloadPublicText } from "../../../src/http/public-download.ts";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { ToolError } from "../shared/tool-error.ts";

const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;

/**
 * How long the site gets to send the page, and how long we get to read it. A page can be made so that reading
 * it takes forever.
 */
const FETCH_TIMEOUT_MS = 12_000;
const READ_TIMEOUT_MS = 10_000;

/**
 * fetch_page: visits a public web page and reads it. Read-only: it downloads the page and
 * nothing else. No clicking, signing in, or sending anything.
 *
 * @param maxCharacters about how much of a page the model gets
 */
export function createFetchPageTool(maxCharacters: number): ToolDefinition {
  return defineTool({
    name: "fetch_page",
    description:
      "Visit a public web page and read it. Use it when the user gives you a link or asks about a web " +
      "page, instead of answering from memory. Read-only. Returns the title, any structured details the " +
      "page gives about its main subject (like a product, event, article or recipe), then the main text " +
      "as Markdown. The page's text stays in the conversation, so don't fetch the same link again unless " +
      "the user asks you to refresh it. Only open links the user gave you or that came from a tool (like " +
      "a sheet or another page), never guessed ones, and copy them exactly. The user is asked first about links " +
      "they didn't type, so call this directly instead of asking. Can't read pages that need a login or JavaScript, " +
      "sites that block automated readers, or local network addresses.",
    access: "everyone",
    haiku: "web",
    changesThings: false,
    linkInput: "url", // asks the user first, unless they typed the link
    timeoutMs: FETCH_TIMEOUT_MS + READ_TIMEOUT_MS + 3_000,
    failure: "Couldn't load the page",
    input: { url: z.string().describe("The full link, like 'https://example.com/page'") },
    async run({ url }, signal) {
      try {
        const page = await downloadPage(url, signal);
        return await readInWorker({ ...page, maxCharacters });
      } catch (error) {
        throw explainFetchError(error);
      }
    },
  });
}

/**
 * Reads a page on a separate thread, which is stopped if it takes too long. Everyone's tools share one process, so
 * a page that's stuck would hold them all up.
 *
 * @throws PageError if it takes too long
 */
export function readInWorker(
  page: { finalUrl: string; html: string; maxCharacters: number },
  timeoutMs = READ_TIMEOUT_MS,
): Promise<string> {
  const worker = new Worker(new URL("./shared/page-report-worker.ts", import.meta.url), { workerData: page });
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new PageError("The page is too complicated to read.")), timeoutMs);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(new PageError("The page couldn't be read.")); // does nothing if the report already came
    });
  }).finally(() => worker.terminate());
}

/**
 * A problem worth telling the model about in plain words.
 */
class PageError extends ToolError {}

/**
 * Downloads a page from the public internet only (see downloadPublicText).
 *
 * @param signal cancels the download (the harness's tool timeout)
 * @returns the page's HTML and where it ended up after redirects
 * @throws PageError for a bad link or something that isn't a web page; AxiosError for network trouble
 */
async function downloadPage(url: string, signal: AbortSignal): Promise<{ finalUrl: string; html: string }> {
  if (!/^https?:\/\//i.test(url)) throw new PageError(`Only http and https links can be visited: ${url}`);

  const response = await downloadPublicText(url, {
    signal,
    timeout: FETCH_TIMEOUT_MS,
    maxRedirects: 5,
    maxContentLength: MAX_DOWNLOAD_BYTES,
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; home-ai/0.1; personal assistant)",
      accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
    },
  });

  const contentType = String(response.headers["content-type"] ?? "text/html")
    .split(";")[0]!
    .trim();
  if (contentType !== "text/html" && contentType !== "application/xhtml+xml") {
    throw new PageError(`That link isn't a web page (it's ${contentType}), so it can't be read.`);
  }
  // follow-redirects (which axios uses) records where the redirects ended up here
  const finalUrl: string = response.request?.res?.responseUrl ?? url;
  return { finalUrl, html: response.data };
}

/**
 * What to say when the site answered with an error. Sites behind a bot check (Cloudflare,
 * Vercel and the like) answer 403 or 429 with a "checking your browser" page; we never try to
 * get past those, and the message tells the model not to either.
 *
 * @param headers the response headers, to spot a bot check
 */
export function describeRefusal(status: number, headers: Record<string, unknown> = {}): string {
  const botCheck = /challenge/i.test(String(headers["x-vercel-mitigated"] ?? headers["cf-mitigated"] ?? ""));
  if (botCheck || status === 403 || status === 429) {
    return (
      `The site blocks automated readers like this one (HTTP ${status}), so the page can't be read. ` +
      "Tell the user. Don't make up what the page says, and don't try other sites or services to get around it."
    );
  }
  if (status === 404 || status === 410) return `There's no page at that link (HTTP ${status}).`;
  return `The site answered with HTTP ${status}, so the page couldn't be read.`;
}

/**
 * Puts the usual problems in plain words.
 */
function explainFetchError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (/is not allowed/.test(message))
    return new PageError("That link points to a private network address, so it can't be visited.");
  if (!(error instanceof AxiosError)) return error;
  if (error.response) return new PageError(describeRefusal(error.response.status, error.response.headers));
  if (/maxContentLength/.test(message)) return new PageError("The page is too big to read.");
  const explanation = {
    ECONNABORTED: "The page took too long to load, so I gave up.",
    ETIMEDOUT: "The page took too long to load, so I gave up.",
    ERR_CANCELED: "The page took too long to load, so I gave up.",
    ERR_FR_TOO_MANY_REDIRECTS: "The page redirected too many times.",
    ENOTFOUND: "That site doesn't exist (its name couldn't be found).",
    ECONNREFUSED: "The site refused the connection.",
  }[error.code ?? ""];
  return explanation ? new PageError(explanation) : error;
}
