import { canOpenApp } from "../../../src/auth/access.ts";
import type { Identity } from "../../../src/auth/auth.ts";
import type { PersonalCalendars } from "../../../src/calendars/personal-calendars.ts";
import { RequestError } from "../../../src/http/request-error.ts";
import type { Config } from "../config.ts";
import { toLocalTool } from "../harness/define-tool.ts";
import type { ToolRegistry } from "../harness/registry.ts";
import { ChatSession } from "../harness/session.ts";
import type { HaikuSwitch } from "../shared/haiku-switches.ts";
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
   * Ends this person's chat, if they have one, and starts a new one with the home model.
   */
  start(requester: Identity): ChatSession {
    return this.#open(requester, new ChatSession(this.#tools, this.#config, requester.user));
  }

  /**
   * Ends this person's chat, if they have one, and starts a new one with Haiku.
   *
   * @param canSee the switches that are on
   * @throws RequestError if they may not use Haiku
   */
  startWithHaiku(requester: Identity, canSee: HaikuSwitch[]): ChatSession {
    const { haiku } = this.#config;
    if (!haiku || !this.mayUseHaiku(requester)) throw new RequestError("Only admins can use Haiku.", 403);
    const config = { ...this.#config, model: haiku };
    const tools = this.#tools.limitToHaiku(canSee);
    return this.#open(requester, new ChatSession(tools, config, requester.user, canSee));
  }

  #open(requester: Identity, session: ChatSession): ChatSession {
    this.end(requester);
    this.#sessions.set(requester.user, session);
    return session;
  }

  /**
   * Only admins, and only with an API key in .env.
   */
  mayUseHaiku(requester: Identity): boolean {
    return requester.admin && this.#config.haiku !== null;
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
   * Whether anyone has a chat that would be lost if the server stopped. A chat ends by itself after a while
   * without a message.
   */
  hasOpen(): boolean {
    return [...this.#sessions.values()].some((session) => !session.ended);
  }

  /**
   * The tools this person may use in a chat. Checked for every message, so a change to someone's apps counts
   * right away. In a Haiku chat, it's only the ones that are switched on.
   *
   * @param session their chat, or null if they haven't started one
   */
  getToolsFor(requester: Identity, session: ChatSession | null): ToolRegistry {
    const username = requester.user;
    const people = username ? { readCalendars: () => this.#calendars.readVisibleTo(username), username } : null;
    const calendarTools = createCalendarTools(new CalendarReader(this.#config.familyHubUrl, people)).map(toLocalTool);
    const tools = this.#tools.with(calendarTools).limitToPerson({
      admin: requester.admin,
      canOpenApp: (appId) => canOpenApp(requester, appId),
    });
    return session?.haikuCanSee ? tools.limitToHaiku(session.haikuCanSee) : tools;
  }

  /**
   * Ends every chat, so their logs get a run_end line.
   */
  closeAll(): void {
    for (const session of this.#sessions.values()) session.close();
  }
}
