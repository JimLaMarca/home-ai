import { canOpenApp } from "../../../src/auth/access.ts";
import type { Identity } from "../../../src/auth/auth.ts";
import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import type { Config } from "../config.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { ChatSession } from "../harness/session.ts";
import { CalendarReader } from "../shared/calendar-reader.ts";
import { createCalendarTools } from "../tools/calendar.ts";

type ChatsOptions = { tools: ToolRegistry; calendars: PersonalCalendars; config: Config };

/**
 * Everyone's chats. Each person has one at a time, and it starts with their first message. When login is off,
 * everyone at this computer shares one.
 */
export class Chats {
  #tools: ToolRegistry;
  #calendars: PersonalCalendars;
  #config: Config;
  #sessions = new Map<string | null, ChatSession>(); // by username

  constructor({ tools, calendars, config }: ChatsOptions) {
    this.#tools = tools;
    this.#calendars = calendars;
    this.#config = config;
  }

  /**
   * @returns this person's chat, or null if they haven't started one
   */
  find({ user }: Identity): ChatSession | null {
    return this.#sessions.get(user) ?? null;
  }

  /**
   * Ends this person's chat, if they have one, and starts a new one.
   */
  start(requester: Identity): ChatSession {
    this.end(requester);
    const session = new ChatSession(this.#tools, this.#config, requester.user);
    this.#sessions.set(requester.user, session);
    return session;
  }

  end({ user }: Identity): void {
    this.#sessions.get(user)?.close();
    this.#sessions.delete(user);
  }

  /**
   * Whether a chat with this ID can still write to its log.
   */
  isOpen(runId: string): boolean {
    return [...this.#sessions.values()].some((session) => session.runId === runId && !session.ended);
  }

  /**
   * The tools this person may use. Checked for every message, so a change to someone's apps counts
   * right away.
   */
  getToolsFor(requester: Identity): ToolRegistry {
    const username = requester.user;
    const people = username ? { readCalendars: () => this.#calendars.readVisibleTo(username), username } : null;
    const calendarTools = createCalendarTools(new CalendarReader(this.#config.familyHubUrl, people)).map(toLocalTool);
    return this.#tools.with(calendarTools).limitToPerson({
      admin: requester.admin,
      canOpenApp: (appId) => canOpenApp(requester, appId),
    });
  }

  /**
   * Ends every chat, so their logs get a run_end line.
   */
  closeAll(): void {
    for (const session of this.#sessions.values()) session.close();
  }
}
