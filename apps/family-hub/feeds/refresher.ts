/**
 * Keeps the latest answer from a service, and asks again every so often. When the service doesn't
 * answer, the old answer stays.
 */
export class Refresher<Data> {
  #name: string;
  #read: () => Promise<Data>;
  #latest: { data: Data; readAt: number } | null = null;

  /**
   * @param name what to call it in the log
   * @param read asks the service. Its errors are logged, so they must never include a key.
   */
  constructor(name: string, read: () => Promise<Data>) {
    this.#name = name;
    this.#read = read;
  }

  /**
   * The latest answer and when it came, or null if there hasn't been one yet.
   */
  get latest(): { data: Data; readAt: number } | null {
    return this.#latest;
  }

  async refresh(): Promise<void> {
    try {
      this.#latest = { data: await this.#read(), readAt: Date.now() };
    } catch (error) {
      console.error(`${this.#name}: ${(error as Error).message}`);
    }
  }

  start(everyMs: number): void {
    void this.refresh();
    setInterval(() => void this.refresh(), everyMs);
  }
}
