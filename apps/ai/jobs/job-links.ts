import { KnownLinks, simplifyAddress } from "../harness/known-links.ts";
import type { Tool, ToolRegistry } from "../harness/registry.ts";
import type { Job } from "./job.ts";
import { findPageChanges, type RememberedPage } from "./page-changes.ts";

/**
 * What a phone turns into a link: anything with http, "www.", a path, or a subdomain. Something like
 * "Dr.Smith" doesn't count.
 */
const LINK_IN_TEXT =
  /(?<![@\p{L}\d.-])(?:https?:\/\/[^\s<>"]+|www\.[^\s<>"]+|(?:[\p{L}\d-]+\.)+\p{L}{2,}(?::\d+)?[/?#][^\s<>"]*|(?:[\p{L}\d-]+\.){2,}\p{L}{2,})/giu;

/**
 * An address without a path, like "example.com". Only common endings, so "Node.js" isn't one.
 */
const PLAIN_SITE =
  /(?<![@\p{L}\d./-])[\p{L}\d-]+\.(?:com|org|net|edu|gov|io|dev|app|blog|co|us|uk|ca)(?![\p{L}\d/-])/giu;

const WHOLE_PAGE_HINT =
  " If the instructions ask for a full list, a total or old things too, call fetch_page again with whole_page set to true.";

/**
 * The punctuation after a link that belongs to the sentence
 */
const PUNCTUATION_AFTER = /[.,;:!?)\]}'"*]+$/;

function getJobText(job: Job): string {
  return [job.instructions, ...job.nextTimeOnly.map((note) => note.text)].join("\n");
}

/**
 * The web addresses in a job's instructions, which are the ones it may open.
 */
export function listAddresses(job: Job): string[] {
  const text = getJobText(job);
  const found = [...(text.match(LINK_IN_TEXT) ?? []), ...(text.match(PLAIN_SITE) ?? [])];
  return [...new Set(found.map((address) => address.replace(PUNCTUATION_AFTER, "")))];
}

/**
 * The web pages a job may open: only the addresses in its own instructions. Nobody is there to approve
 * another one, and a page or an event could have hidden words that try to get your calendar sent to a website.
 */
export class JobLinks {
  #tools: ToolRegistry;
  #mayOpen = new KnownLinks();
  #mayShow = new KnownLinks();
  #tried = new KnownLinks();
  #failedSites = new Set<string>();
  readonly #addresses: string[];
  #earlierPages: Record<string, RememberedPage>;
  #now: Date;
  /**
   * The pages it read this time, to remember once the text has gone out
   */
  readonly readPages: Record<string, RememberedPage> = {};

  /**
   * @param tools has the fetch_page tool that does the reading
   * @param earlierPages what the pages said when the last text went out, by address
   */
  constructor(job: Job, tools: ToolRegistry, earlierPages: Record<string, RememberedPage>, now: Date) {
    this.#tools = tools;
    this.#earlierPages = earlierPages;
    this.#now = now;
    const text = getJobText(job);
    this.#mayOpen.addFromMessage(text);
    this.#mayShow.addFromMessage(text);
    this.#addresses = listAddresses(job);
  }

  /**
   * fetch_page for this job, or nothing when its instructions have no links.
   */
  listTools(): Tool[] {
    if (!this.#tools.has("fetch_page") || this.#mayOpen.isEmpty) return [];
    return [
      {
        name: "fetch_page",
        description:
          "Read a web page whose address is in the instructions. Copy the address exactly. No other page can be opened, not even one that this page links to. " +
          "If an earlier text already covered this page, you only get what's new on it since then.",
        inputSchema: {
          type: "object",
          properties: {
            url: { type: "string" },
            whole_page: {
              type: "boolean",
              description:
                "Also get what hasn't changed. Only when the instructions ask for a total, a full list, or everything on the page",
            },
          },
          required: ["url"],
        },
        access: "admin",
        haiku: "never",
        needsApproval: false,
        call: async ({ url, whole_page: wholePage }, signal) =>
          this.#openPage(String(url ?? ""), wholePage === true, signal),
      },
    ];
  }

  async #openPage(url: string, wholePage: boolean, signal: AbortSignal) {
    if (!this.#mayOpen.has(url)) {
      return {
        ok: false,
        declined: true,
        text: "Not opened: that address isn't in the instructions. Carry on without it, and don't try other addresses.",
      };
    }
    this.#tried.add(url);
    const site = readSite(url);
    this.#failedSites.add(site);
    const result = await this.#tools.callTool("fetch_page", { url }, signal);
    if (!result.ok) return result;
    this.#failedSites.delete(site);
    this.#mayShow.addFromMessage(result.text);

    const address = simplifyAddress(url)!;
    const earlier = this.#earlierPages[address];
    const { newText, page } = findPageChanges(result.text, earlier, this.#now);
    this.readPages[address] = page;
    if (!earlier || wholePage) return result;
    const lastTime = new Date(earlier.readAt).toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
    const title = result.text.split("\n")[0];
    if (!newText)
      return {
        ok: true,
        text: `${title}\nNothing new on this page since the last text, on ${lastTime}.${WHOLE_PAGE_HINT}`,
      };
    return {
      ok: true,
      text: `${title}\nNew on this page since the last text, on ${lastTime}. The rest is left out.${WHOLE_PAGE_HINT}\n\n${newText}`,
    };
  }

  /**
   * The addresses in the instructions that the model hasn't tried to open. It sometimes makes up what's on
   * a page instead, so this can't be left to the model.
   */
  listUnopened(): string[] {
    return this.#addresses.filter((address) => !this.#tried.has(address));
  }

  /**
   * The sites that couldn't be read, for the note at the end of the text.
   */
  listFailedSites(): string[] {
    return [...this.#failedSites];
  }

  /**
   * Takes out links that aren't in the instructions or on a page it read. The model could be tricked into
   * writing one with your information in it, and Messages may open links by itself to show a preview.
   */
  removeUnknownLinks(message: string): string {
    return message.replace(LINK_IN_TEXT, (match) => {
      const link = match.replace(PUNCTUATION_AFTER, "");
      if (this.#mayShow.has(match) || this.#mayShow.has(link)) return match;
      return `(link removed)${match.slice(link.length)}`;
    });
  }
}

/**
 * The site in an address, like "blog.example.com".
 */
export function readSite(address: string): string {
  return URL.parse(/^https?:/i.test(address) ? address : `https://${address}`)?.host ?? address;
}
