import type { Adapter, AdapterPayload } from "oidc-provider";

type StoredItem = { payload: AdapterPayload; expiresAt: number };

// "AccessToken:abc123" -> the item. Shared by every kind of item, since a grant covers several.
const items = new Map<string, StoredItem>();

/**
 * Where the login service keeps logins in progress: codes, tokens and the like. They only live a
 * few minutes and are only needed while an app signs someone in, so memory is enough. Restarting
 * the server just means a half-finished login has to start again.
 */
export class MemoryStorage implements Adapter {
  #kind: string;

  /**
   * @param kind what this one stores, like "AccessToken"
   */
  constructor(kind: string) {
    this.#kind = kind;
  }

  async upsert(id: string, payload: AdapterPayload, expiresInSec: number): Promise<void> {
    this.#removeExpired();
    items.set(this.#getKey(id), { payload, expiresAt: Date.now() + expiresInSec * 1000 });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    this.#removeExpired();
    return items.get(this.#getKey(id))?.payload;
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    this.#removeExpired();
    for (const [key, { payload }] of items) {
      if (key.startsWith(`${this.#kind}:`) && payload.uid === uid) return payload;
    }
    return undefined;
  }

  // Only for signing in on TVs and the like, which is turned off.
  async findByUserCode(): Promise<undefined> {
    return undefined;
  }

  async consume(id: string): Promise<void> {
    const item = items.get(this.#getKey(id));
    if (item) item.payload.consumed = Math.floor(Date.now() / 1000);
  }

  async destroy(id: string): Promise<void> {
    items.delete(this.#getKey(id));
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    for (const [key, { payload }] of items) {
      if (payload.grantId === grantId) items.delete(key);
    }
  }

  #getKey(id: string): string {
    return `${this.#kind}:${id}`;
  }

  #removeExpired(): void {
    const now = Date.now();
    for (const [key, { expiresAt }] of items) {
      if (expiresAt <= now) items.delete(key);
    }
  }
}
