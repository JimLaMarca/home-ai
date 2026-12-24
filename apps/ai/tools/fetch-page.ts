import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import axios, { AxiosError } from "axios";
import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";
import { globalHttpAgent, globalHttpsAgent } from "request-filtering-agent";
import { z } from "zod";

/**
 * How much text one page can hand the model, about 6k tokens unless the setting says otherwise.
 */
const MAX_CHARACTERS = Number(process.env.HOME_AI_MAX_RESULT_CHARS) || 24_000;

/**
 * The page's structured data gets at most this much of MAX_CHARACTERS.
 */
const MAX_DATA_CHARACTERS = MAX_CHARACTERS / 2;

const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024;

/**
 * Gives up on a slow site a bit before the harness's 15-second tool timeout, so the model
 * gets a clear message instead of a generic timeout.
 */
const FETCH_TIMEOUT_MS = 12_000;

/**
 * Structured data the model can't use: site boilerplate, images and videos.
 */
const SKIPPED_TYPES = new Set(["WebSite", "WebPage", "BreadcrumbList", "ImageObject", "VideoObject", "SearchAction"]);

/**
 * Fields that are just links, images or IDs, and visitors' reviews and comments, which can fill half
 * the report. The average rating stays.
 */
const SKIPPED_FIELDS = new Set([
  "@context",
  "@id",
  "url",
  "image",
  "logo",
  "thumbnailUrl",
  "sameAs",
  "potentialAction",
  "mainEntityOfPage",
  "isPartOf",
  "review",
  "reviews",
  "comment",
]);

/**
 * What people ask about most, so it goes first and is the last to be cut when a page is too long.
 */
const FIRST_FIELDS = [
  "@type",
  "name",
  "headline",
  "offers",
  "recipeYield",
  "prepTime",
  "cookTime",
  "totalTime",
  "recipeIngredient",
  "recipeInstructions",
];

/**
 * Long and rarely asked about, so it goes last.
 */
const LAST_FIELDS = ["nutrition", "aggregateRating", "keywords"];

/**
 * fetch_page: visits a public web page and reads it. Read-only: it downloads the page and
 * nothing else. No clicking, signing in, or sending anything.
 *
 * @param server the MCP server to add the tool to
 */
export function registerFetchPage(server: McpServer): void {
  server.registerTool(
    "fetch_page",
    {
      description:
        "Visit a public web page and read it. Use it when the user gives you a link or asks about a web " +
        "page, instead of answering from memory. Read-only. Returns the title, any structured details the " +
        "page gives about its main subject (like a product, event, article or recipe), then the main text " +
        "as Markdown. The page's text stays in the conversation, so don't fetch the same link again unless " +
        "the user asks you to refresh it. Only open links the user gave you or that came from a tool (like " +
        "a sheet or another page), never guessed ones, and copy them exactly. The user is asked first about links " +
        "they didn't type, so call this directly instead of asking. Can't read pages that need a login or JavaScript, " +
        "sites that block automated readers, or local network addresses.",
      annotations: { readOnlyHint: true },
      _meta: { "home-ai/link-input": "url" }, // asks the user first, unless they typed the link
      inputSchema: { url: z.string().describe("The full link, like 'https://example.com/page'") },
    },
    async ({ url }, { signal }) => {
      try {
        const page = await downloadPage(url, signal);
        return { content: [{ type: "text", text: await buildPageReport(page.finalUrl, page.html) }] };
      } catch (error) {
        return { content: [{ type: "text", text: describeFetchError(error) }], isError: true };
      }
    },
  );
}

/**
 * A problem worth telling the model about in plain words.
 */
class PageError extends Error {}

/**
 * Downloads a page from the public internet only.
 *
 * The request-filtering agents refuse to connect to this machine, the home network, cloud
 * metadata and other non-public addresses. They check the real address at connect time, after
 * the DNS lookup, and for every redirect too, so a public-looking link can't sneak through.
 *
 * @param signal cancels the download (the harness's tool timeout)
 * @returns the page's HTML and where it ended up after redirects
 * @throws PageError for a bad link or something that isn't a web page; AxiosError for network trouble
 */
async function downloadPage(url: string, signal: AbortSignal): Promise<{ finalUrl: string; html: string }> {
  if (!/^https?:\/\//i.test(url)) throw new PageError(`Only http and https links can be visited: ${url}`);

  const response = await axios.get<string>(url, {
    httpAgent: globalHttpAgent,
    httpsAgent: globalHttpsAgent,
    proxy: false, // a proxy from the environment would skip the agents' address check
    signal,
    timeout: FETCH_TIMEOUT_MS,
    maxRedirects: 5,
    maxContentLength: MAX_DOWNLOAD_BYTES,
    responseType: "text",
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
 * Builds what the model sees: the title and basic details, the page's structured data if it
 * has any, then as much of the main text as fits.
 *
 * @param finalUrl where the page ended up, after redirects
 * @param html the page's HTML
 * @returns the report, at most about MAX_CHARACTERS long
 */
export async function buildPageReport(finalUrl: string, html: string): Promise<string> {
  const { document } = parseHTML(html);
  keepHeadingLinks(document as unknown as Document);
  // useAsync: false keeps Defuddle from calling outside services (like YouTube's) on its own,
  // which would skip the address check above and send your links to third parties.
  const page = await Defuddle(document as unknown as Document, finalUrl, {
    markdown: true,
    removeImages: true,
    useAsync: false,
  });

  const parts = [`# ${page.title || "(no title)"}`, `Link: ${finalUrl}`];
  const published = page.published?.split(",")[0]?.trim().slice(0, 10);
  const details = [
    page.site && `Site: ${page.site}`,
    page.author && `By: ${page.author}`,
    published && `Published: ${published}`,
  ];
  if (details.some(Boolean)) parts.push(details.filter(Boolean).join(" · "));
  if (page.description) parts.push(`Description: ${page.description}`);

  const data = trimStructuredData(page.schemaOrgData);
  if (data) {
    parts.push(
      "",
      "## Structured details (the page's own schema.org data)",
      "",
      cutToLength(JSON.stringify(data), MAX_DATA_CHARACTERS),
    );
  }

  const roomForText = Math.max(0, MAX_CHARACTERS - parts.join("\n").length - 50);
  const text = tidyPageText(page.content ?? "");
  parts.push("", "## Page text", "", text ? cutToLength(text, roomForText) : "(no readable text found)");
  return parts.join("\n");
}

/**
 * Defuddle takes the links out of headings, but on a blog's front page those are the posts. So a heading
 * that's one whole link becomes a normal line with that link. Links to a spot on the same page don't count.
 */
function keepHeadingLinks(document: Document): void {
  for (const heading of document.querySelectorAll("h2, h3, h4")) {
    const link = heading.querySelector("a[href]");
    const title = heading.textContent?.trim();
    if (!link || !title || link.textContent?.trim() !== title || link.getAttribute("href")!.startsWith("#")) continue;
    const line = document.createElement("p");
    line.append(link);
    heading.replaceWith(line);
  }
}

/**
 * Takes out what only uses up space: leftover images, and the addresses of links in the middle of
 * a sentence. On a Wikipedia page those can be half of the text. A link on a line of its own, like
 * in a list of recipes or a blog's headings, keeps its address so the model can open it.
 *
 * @param markdown the page's text, as Defuddle returns it
 */
export function tidyPageText(markdown: string): string {
  const address = String.raw`\((?:\\.|[^()\\]|\([^()]*\))*\)`; // (https://… "title"), which can have brackets in it
  const image = new RegExp(String.raw`!\[[^\]]*\]${address}`, "g");
  const link = new RegExp(String.raw`\[((?:\\.|[^\[\]\\])*)\]${address}`, "g");
  const onlyLink = new RegExp(String.raw`^\s*(?:(?:[-*+]|\d+\.|#+)\s+)*(?!\[\])${link.source}\s*$`);

  return markdown
    .replace(image, "")
    .split("\n")
    .map((line) => (onlyLink.test(line) ? line : line.replace(link, "$1")).trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Strips the page's schema.org data down to what's about its subject: drops site boilerplate,
 * images, links and IDs, and puts the fields people ask about first.
 *
 * @param data the raw schema.org data from Defuddle
 * @returns what's left, or undefined if nothing useful is
 */
export function trimStructuredData(data: unknown): unknown {
  if (Array.isArray(data)) {
    const items = data.map(trimStructuredData).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (typeof data === "string") return /^https?:\/\/\S+$/.test(data) ? undefined : data;
  if (!data || typeof data !== "object") return data;

  const types = [(data as Record<string, unknown>)["@type"]].flat();
  if (types.some((type) => SKIPPED_TYPES.has(type as string))) return undefined;
  const kept = Object.entries(data)
    .filter(([key]) => !SKIPPED_FIELDS.has(key))
    .map(([key, value]) => [key, trimStructuredData(value)] as const)
    .filter(([, value]) => value !== undefined)
    .sort(([first], [second]) => rankField(first) - rankField(second));
  return kept.length && !(kept.length === 1 && kept[0]![0] === "@type") ? Object.fromEntries(kept) : undefined;
}

/**
 * Where a field goes in the structured data: lower comes first. Fields in neither list stay in
 * the page's own order, in between.
 */
function rankField(name: string): number {
  if (FIRST_FIELDS.includes(name)) return FIRST_FIELDS.indexOf(name);
  return FIRST_FIELDS.length + LAST_FIELDS.indexOf(name) + 1;
}

/**
 * Cuts text down to a length, at a line break where possible, and says it was cut.
 */
function cutToLength(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastLineBreak = cut.lastIndexOf("\n");
  const kept = lastLineBreak > maxLength * 0.8 ? cut.slice(0, lastLineBreak) : cut;
  return `${kept}\n\n(…the rest was cut to keep this short.)`;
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
 * Turns a failure into a message for the model.
 */
function describeFetchError(error: unknown): string {
  if (error instanceof PageError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  if (/is not allowed/.test(message)) return "That link points to a private network address, so it can't be visited.";
  if (error instanceof AxiosError) {
    if (error.response) return describeRefusal(error.response.status, error.response.headers);
    if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT" || error.code === "ERR_CANCELED") {
      return "The page took too long to load, so I gave up.";
    }
    if (error.code === "ERR_FR_TOO_MANY_REDIRECTS") return "The page redirected too many times.";
    if (/maxContentLength/.test(message)) return "The page is too big to read.";
    if (error.code === "ENOTFOUND") return "That site doesn't exist (its name couldn't be found).";
    if (error.code === "ECONNREFUSED") return "The site refused the connection.";
  }
  return `Couldn't load the page: ${message}`;
}
