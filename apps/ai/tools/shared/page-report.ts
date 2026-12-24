import { Defuddle } from "defuddle/node";
import { parseHTML } from "linkedom";

/**
 * The page's structured data gets at most this share of the report.
 */
const DATA_SHARE = 0.5;

/**
 * Only this many times the report's length gets tidied, since most of a very long page is cut anyway.
 */
const TIDY_AT_MOST = 5;

/**
 * Longer "links" stay as they are. Without a limit, a page full of "[" takes forever to search.
 */
const MAX_LINK_LENGTH = 1000;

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
 * Builds what the model sees: the title and basic details, the page's structured data if it
 * has any, then as much of the main text as fits.
 *
 * @param finalUrl where the page ended up, after redirects
 * @param html the page's HTML
 * @param maxCharacters about how long the report may be
 */
export async function buildPageReport(finalUrl: string, html: string, maxCharacters = 24_000): Promise<string> {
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
      cutToLength(JSON.stringify(data), maxCharacters * DATA_SHARE),
    );
  }

  const roomForText = Math.max(0, maxCharacters - parts.join("\n").length - 50);
  const text = tidyPageText((page.content ?? "").slice(0, maxCharacters * TIDY_AT_MOST));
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
  const address = String.raw`\((?:\\.|[^()\\]|\([^()]{0,${MAX_LINK_LENGTH}}\)){0,${MAX_LINK_LENGTH}}\)`; // (https://… "title"), which can have brackets in it
  const image = new RegExp(String.raw`!\[[^\]]{0,${MAX_LINK_LENGTH}}\]${address}`, "g");
  const link = new RegExp(String.raw`\[((?:\\.|[^\[\]\\]){0,${MAX_LINK_LENGTH}})\]${address}`, "g");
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
