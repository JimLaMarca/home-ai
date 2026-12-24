import { ToolError } from "../../shared/tool-error.ts";

/**
 * The longest to-do Family Hub takes, with the person's name in front.
 */
export const MAX_TODO_LENGTH = 120;

/**
 * What every tool that uses Family Hub has in common. Only people who can open Family Hub get it.
 */
export const FAMILY_HUB_TOOL = { access: { app: "family-hub" }, failure: "Something went wrong with Family Hub" };

/**
 * A Family Hub problem the model can pass on to the user, in plain words.
 */
export class FamilyHubError extends ToolError {}

/**
 * A room's Govee sensor. stale means the reading is old.
 */
export type Room = { name: string; temp_f: number | null; humidity: number | null; stale: boolean };

type Bucket = "now" | "soon" | "later";

/**
 * Something that's still to do, like "Jim: Wash the car".
 */
export type Todo = { id: number; title: string; when: Bucket };

/**
 * The few things the AI may do in Family Hub: read the shared to-do list, add to it and check things off, and
 * read the room temperatures. There's nothing here to change or delete to-dos.
 */
export class FamilyHub {
  #baseUrl: string;

  constructor(baseUrl: string) {
    this.#baseUrl = baseUrl;
  }

  /**
   * @returns what's still to do, soonest first
   */
  async listTodos(): Promise<Todo[]> {
    type SavedTodo = { id: number; title: string; done_at: string | null };
    const { buckets } = await this.#send<{ buckets: Record<Bucket, SavedTodo[]> }>("GET", "/api/todos");
    return (["now", "soon", "later"] as const).flatMap((when) =>
      buckets[when].filter((todo) => todo.done_at === null).map(({ id, title }) => ({ id, title, when })),
    );
  }

  async addTodo(title: string): Promise<void> {
    await this.#send("POST", "/api/todos", { title, bucket: "now" });
  }

  /**
   * Checks a to-do off, the same as tapping it in Family Hub. It can be brought back there for 30 days.
   */
  async completeTodo(id: number): Promise<void> {
    await this.#send("POST", `/api/todos/${id}/complete`);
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
