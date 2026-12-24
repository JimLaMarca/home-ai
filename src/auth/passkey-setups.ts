import { randomUUID } from "node:crypto";

export const PASSKEY_TIME_LIMIT_MS = 5 * 60_000;

/**
 * Someone setting up a passkey from an invite or a reset link, so before they're signed in.
 */
export type PasskeySetup = {
  username: string;
  /**
   * Does what the link is for, like making the account. Runs once the passkey has been checked, and right before
   * it's saved.
   *
   * @returns the ID of the account that gets the passkey
   */
  onChecked: () => Promise<string>;
};

/**
 * Keeps what each setup is for, while the person looks at their phone. It's only in memory: after a restart they
 * just start over.
 */
export class PasskeySetups {
  #waiting = new Map<string, { setup: PasskeySetup; expiresAt: number }>();

  /**
   * @returns an ID to find it with
   */
  add(setup: PasskeySetup): string {
    for (const [id, { expiresAt }] of this.#waiting) if (expiresAt <= Date.now()) this.#waiting.delete(id);
    const id = randomUUID();
    this.#waiting.set(id, { setup, expiresAt: Date.now() + PASSKEY_TIME_LIMIT_MS });
    return id;
  }

  find(id: string | null | undefined): PasskeySetup | undefined {
    const found = this.#waiting.get(id ?? "");
    return found && found.expiresAt > Date.now() ? found.setup : undefined;
  }
}
