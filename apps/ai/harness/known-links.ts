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
   * Remembers every link in something you typed, with or without "https://".
   */
  addFromMessage(message: string): void {
    const links =
      message.match(/https?:\/\/[^\s<>"]+|(?:[\p{L}\d-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#][^\s<>"]*)?/giu) ?? [];
    for (const link of links) {
      this.add(link);
      // "Read (example.com/page)." could end before the ")." or after it, so both count.
      for (let shorter = link; /[^\p{L}\d/]$/u.test(shorter); ) {
        shorter = shorter.slice(0, -1);
        this.add(shorter);
      }
    }
  }

  add(link: string): void {
    const address = simplifyAddress(link);
    if (address) this.#links.add(address);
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
  }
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
