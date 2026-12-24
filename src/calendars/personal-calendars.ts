import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CalendarEvent, PersonCalendar } from "./calendar-event.ts";
import { CalendarError, cleanCalendarLink, downloadCalendar } from "./download-calendar.ts";
import { readCalendarName, readIcs } from "./read-ics.ts";

const DAY_MS = 24 * 60 * 60_000;
const REFRESH_MS = 5 * 60_000;
const RETRY_MS = 60_000;
/**
 * Older than this, and the person should know it isn't up to date.
 */
const BEHIND_MS = 60 * 60_000;
/**
 * Holidays hardly ever change, so once a day is plenty.
 */
const HOLIDAYS_REFRESH_MS = DAY_MS;
const HOLIDAYS_KEY = ""; // no username is empty
/**
 * How long to hold up a page that's waiting for a calendar's first download
 */
const MAX_WAIT_MS = 5_000;
// The same days as Family Hub's own calendar page.
const PAST_DAYS = 45;
const FUTURE_DAYS = 400;

type SavedCalendar = { link: string; name?: string; isShared: boolean };

type Copy = { link: string; events: CalendarEvent[]; updatedAt: number; triedAt: number; update: Promise<void> | null };

type PersonalCalendarsOptions = {
  download?: (link: string) => Promise<string>;
  getNow?: () => Date;
  maxWaitMs?: number;
  familyLink?: string;
  holidaysLink?: string;
};

/**
 * The calendars people added. Each one is only for the person who added it, until they share it.
 *
 * The links are in data/personal-calendars.json, by username. Anyone with a link can read that calendar, so
 * nothing here ever gives one back. The events are only kept in memory.
 */
export class PersonalCalendars {
  readonly file: string;
  #copies = new Map<string, Copy>();
  #download: (link: string) => Promise<string>;
  #getNow: () => Date;
  #maxWaitMs: number;
  #familyLink: string;
  #holidaysLink: string;

  /**
   * @param options.familyLink the family calendar's link, which nobody needs to add again
   * @param options.holidaysLink a public calendar that everyone gets; "" for none
   */
  constructor(
    file: string,
    {
      download = downloadCalendar,
      getNow = () => new Date(),
      maxWaitMs = MAX_WAIT_MS,
      familyLink = "",
      holidaysLink = "",
    }: PersonalCalendarsOptions = {},
  ) {
    this.file = file;
    this.#download = download;
    this.#getNow = getNow;
    this.#maxWaitMs = maxWaitMs;
    this.#familyLink = familyLink;
    this.#holidaysLink = holidaysLink;
  }

  /**
   * @returns null if they didn't add a calendar
   */
  getSettings(username: string): { name: string; isShared: boolean } | null {
    const saved = this.#readSaved()[username];
    return saved ? { name: saved.name ?? "", isShared: saved.isShared } : null;
  }

  /**
   * Adds someone's calendar, or changes the one they have. A link is tried first, so a wrong one is never saved.
   *
   * @param link "" keeps the calendar they have
   * @throws CalendarError with a message for the person
   */
  async save(username: string, link: string, isShared: boolean): Promise<void> {
    let { link: address, name = "" } = this.#readSaved()[username] ?? {};
    if (link.trim() || !address) {
      address = cleanCalendarLink(link);
      if (address === this.#familyLink) {
        throw new CalendarError(
          "That's the family calendar, which is on Family Hub already. In Google Calendar's settings, pick your own calendar on the left and copy its link.",
        );
      }
      const { events, name: newName } = await this.#fetchCalendar(address);
      name = newName;
      const now = this.#getNow().getTime();
      this.#copies.set(username, { link: address, events, updatedAt: now, triedAt: now, update: null });
    }
    this.#writeSaved({ ...this.#readSaved(), [username]: { link: address, name, isShared } });
  }

  remove(username: string): void {
    this.#copies.delete(username);
    const { [username]: removed, ...others } = this.#readSaved();
    if (removed) this.#writeSaved(others);
  }

  /**
   * The calendars someone may see: the shared ones, their own, and the holidays last.
   *
   * @param username null for only the shared ones
   */
  async readVisibleTo(username: string | null): Promise<PersonCalendar[]> {
    const visible = Object.entries(this.#readSaved()).filter(([owner, saved]) => saved?.isShared || owner === username);
    const reading = visible.map(async ([owner, saved]) => ({
      username: owner,
      isShared: saved!.isShared,
      ...(await this.#readCopy(owner, saved!.link, REFRESH_MS)),
    }));
    const holidays = this.#holidaysLink
      ? [
          this.#readCopy(HOLIDAYS_KEY, this.#holidaysLink, HOLIDAYS_REFRESH_MS).then((copy) => ({
            username: null,
            isShared: true,
            ...copy,
          })),
        ]
      : [];
    return Promise.all([...reading, ...holidays]);
  }

  /**
   * Gives what it has right away, and updates in the background when that's older than refreshMs.
   *
   * @param key whose copy it is: a username, or HOLIDAYS_KEY
   */
  async #readCopy(
    key: string,
    link: string,
    refreshMs: number,
  ): Promise<{ events: CalendarEvent[]; isBehind: boolean }> {
    let copy = this.#copies.get(key);
    if (copy?.link !== link) {
      copy = { link, events: [], updatedAt: 0, triedAt: 0, update: null };
      this.#copies.set(key, copy);
    }
    const now = this.#getNow().getTime();
    const isDue = now - copy.updatedAt >= refreshMs && now - copy.triedAt >= RETRY_MS;
    if (isDue && !copy.update) copy.update = this.#update(copy);
    if (copy.updatedAt === 0 && copy.update) await waitUpTo(copy.update, this.#maxWaitMs);
    return { events: copy.events, isBehind: this.#getNow().getTime() - copy.updatedAt > refreshMs + BEHIND_MS };
  }

  async #update(copy: Copy): Promise<void> {
    copy.triedAt = this.#getNow().getTime();
    try {
      copy.events = (await this.#fetchCalendar(copy.link)).events;
      copy.updatedAt = this.#getNow().getTime();
    } catch (error) {
      console.error(`[calendars] couldn't update someone's calendar: ${(error as Error).message}`);
    } finally {
      copy.update = null;
    }
  }

  async #fetchCalendar(link: string): Promise<{ name: string; events: CalendarEvent[] }> {
    const text = await this.#download(link);
    const now = this.#getNow().getTime();
    try {
      return {
        name: readCalendarName(text),
        events: readIcs(text, new Date(now - PAST_DAYS * DAY_MS), new Date(now + FUTURE_DAYS * DAY_MS)),
      };
    } catch {
      throw new CalendarError("That link opens something, but it isn't a calendar.");
    }
  }

  // Read each time, since `npm run user` can change the file while the server is running.
  #readSaved(): Partial<Record<string, SavedCalendar>> {
    const saved: Partial<Record<string, SavedCalendar>> = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, "utf8"))
      : {};
    return Object.assign(Object.create(null), saved); // so a name like "constructor" isn't found by accident
  }

  #writeSaved(calendars: Partial<Record<string, SavedCalendar>>): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporaryFile = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temporaryFile, `${JSON.stringify(calendars, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporaryFile, this.file);
  }
}

async function waitUpTo(work: Promise<void>, maxMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise((resolve) => (timer = setTimeout(resolve, maxMs)))]);
  clearTimeout(timer);
}
