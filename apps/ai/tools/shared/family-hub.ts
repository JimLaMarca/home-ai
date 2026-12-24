/**
 * The longest to-do Family Hub takes, with the person's name in front.
 */
export const MAX_TODO_LENGTH = 120;

/**
 * Marks a tool as part of Family Hub, so only people who can open Family Hub get it (see
 * harness/registry.ts).
 */
export const FAMILY_HUB_TOOL = { "home-ai/app": "family-hub" };

/**
 * A Family Hub problem the model can pass on to the user, in plain words.
 */
export class FamilyHubError extends Error {}

/**
 * A room's Govee sensor. stale means the reading is old.
 */
export type Room = { name: string; temp_f: number | null; humidity: number | null; stale: boolean };

type Todo = { title: string; done_at: string | null };

/**
 * The few things the AI may do in Family Hub: read the shared to-do list and add to it, and read
 * the room temperatures. There's
 * nothing here to check off, change or delete to-dos.
 */
export class FamilyHub {
  #baseUrl: string;

  constructor(baseUrl: string) {
    this.#baseUrl = baseUrl;
  }

  /**
   * @returns what's still to do, like "Jim: Wash the car", soonest first
   */
  async listTodos(): Promise<string[]> {
    const { buckets } = await this.#send<{ buckets: Record<"now" | "soon" | "later", Todo[]> }>("GET", "/api/todos");
    return [...buckets.now, ...buckets.soon, ...buckets.later]
      .filter((todo) => todo.done_at === null)
      .map((todo) => todo.title);
  }

  async addTodo(title: string): Promise<void> {
    await this.#send("POST", "/api/todos", { title, bucket: "now" });
  }

  /**
   * @throws FamilyHubError if there are no readings, like without a Govee key
   */
  async listRooms(): Promise<Room[]> {
    const { available, rooms = [] } = await this.#send<{ available: boolean; rooms?: Room[] }>(
      "GET",
      "/api/tiles/climate",
    );
    if (!available || rooms.length === 0) throw new FamilyHubError("Family Hub has no room temperatures right now.");
    return rooms;
  }

  async #send<Reply>(method: string, path: string, body?: unknown): Promise<Reply> {
    let response: Response;
    try {
      response = await fetch(new URL(path, this.#baseUrl), {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new FamilyHubError("Family Hub isn't running. Open OrbStack or Docker Desktop, then restart home-ai.");
    }
    if (!response.ok) throw new FamilyHubError(`Family Hub answered with an error (${response.status}).`);
    return (await response.json()) as Reply;
  }
}

/**
 * Family Hub, using the address the harness passes to the tool server.
 */
export function connectToFamilyHub(): FamilyHub {
  return new FamilyHub(process.env.HOME_AI_FAMILY_HUB_URL ?? "http://127.0.0.1:8137");
}
