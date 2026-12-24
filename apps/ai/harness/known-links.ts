/**
 * Anything that looks like a web address, with or without "https://".
 */
const ANY_LINK = /https?:\/\/[^\s<>"]+|(?:[\p{L}\d-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#][^\s<>"]*)?/giu;

/**
 * How many ways a link may end, so a page full of ")" can't keep us busy.
 */
const MAX_ENDINGS = 10;

/**
 * The links the AI may open without asking: the ones you typed in this chat, and the ones you've
 * approved since.
 *
 * Opening a link sends its address to that site, so hidden text on a page or in an invite could have the
 * AI put your to-dos in one. That's why even a small difference from what you typed means asking.
 */
export class KnownLinks {
  #links = new Set<string>();
  /**
   * Links with their "#section", for the ones that have one
   */
  #sections = new Set<string>();

  /**
   * Remembers every link in something you typed, with or without "https://".
   */
  addFromMessage(message: string): void {
    for (const link of findLinks(message)) this.add(link);
  }

  /**
   * The links in an answer that may be clickable: only ones that are in here, down to the "#section". A page could
   * have hidden text that gets the AI to write a link with your data in it, and one click would send it.
   *
   * @returns their full addresses, the way a browser writes them
   */
  listSafeLinks(answer: string): string[] {
    const safeLinks = findLinks(answer).filter((link) => {
      const section = readSection(link);
      return this.has(link) && (!section || this.#sections.has(`${simplifyAddress(link)}${section}`));
    });
    const addresses = safeLinks.flatMap((link) =>
      /^https?:/i.test(link) ? [link] : [`https://${link}`, `http://${link}`],
    );
    return [...new Set(addresses.map((address) => URL.parse(address)!.href))];
  }

  /**
   * Remembers the links in what a tool returned, except ones the model sent to a tool itself. Some tools repeat what
   * they were asked, like `No recipes in "https://…"`, and that would let the model get its own link in here.
   *
   * @param sentByModel everything the model has sent to tools, in small letters
   */
  addFromTool(text: string, sentByModel: Iterable<string>): void {
    const sent = [...sentByModel];
    for (const link of findLinks(text)) {
      const written = link.replace(/^https?:\/\//i, "").toLowerCase();
      const address = simplifyAddress(link)?.toLowerCase();
      if (!sent.some((value) => value.includes(written) || (address && value.includes(address)))) this.add(link);
    }
  }

  add(link: string): void {
    const address = simplifyAddress(link);
    if (!address) return;
    this.#links.add(address);
    const section = readSection(link);
    if (section) this.#sections.add(address + section);
  }

  has(link: string): boolean {
    const address = simplifyAddress(link);
    return address !== null && this.#links.has(address);
  }

  get isEmpty(): boolean {
    return this.#links.size === 0;
  }

  clear(): void {
    this.#links.clear();
    this.#sections.clear();
  }
}

/**
 * Finds everything that could be a link. "Read (example.com/page)." could end before the ")." or after it, so
 * both count.
 */
function findLinks(text: string): string[] {
  return (text.match(ANY_LINK) ?? []).flatMap((link) => {
    const versions = [link];
    let shorter = link;
    while (versions.length < MAX_ENDINGS && /[^\p{L}\d/]$/u.test(shorter)) {
      shorter = shorter.slice(0, -1);
      versions.push(shorter);
    }
    return versions;
  });
}

/**
 * Finds every piece of text in a tool call's arguments, however deep, in small letters.
 */
export function listTexts(value: unknown): string[] {
  if (typeof value === "string") return [value.toLowerCase()];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, inner]) => [key.toLowerCase(), ...listTexts(inner)]);
}

function readSection(link: string): string {
  const start = link.indexOf("#");
  return start === -1 ? "" : link.slice(start);
}

/**
 * Leaves out only the differences that can't carry anything to the site: http or https, "www.", an ending
 * slash, and the "#section", which browsers don't send.
 *
 * @returns null if it isn't a web address
 */
export function simplifyAddress(link: string): string | null {
  const trimmed = link.trim();
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  if (!url || !["http:", "https:"].includes(url.protocol)) return null;
  const login = url.username || url.password ? `${url.username}:${url.password}@` : "";
  return login + url.host.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + url.search;
}
