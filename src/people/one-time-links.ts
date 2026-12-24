import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { UserRecord } from "../auth/users.ts";
import { JsonFile } from "../files/json-file.ts";

const DAY_MS = 24 * 60 * 60_000;
export const INVITE_TTL_MS = 7 * DAY_MS;
export const PASSWORD_RESET_TTL_MS = DAY_MS;

const linkSchema = z.object({
  id: z.string(),
  tokenHash: z.string(),
  createdBy: z.string(),
  expiresAt: z.number(), // epoch ms
});
export type SavedLink = z.infer<typeof linkSchema>;
const inviteLinkSchema = linkSchema.extend({ note: z.string(), apps: z.array(z.string()) });
const passwordResetLinkSchema = linkSchema.extend({ userId: z.string(), username: z.string() });

/**
 * What an invite is for. The note says who it's for, so the admin can tell them apart.
 */
export type InviteLink = z.infer<typeof inviteLinkSchema>;

/**
 * Whose password it changes. It has the account's ID because a removed account's username can be
 * used again, and an old link shouldn't work on the new account.
 */
export type PasswordResetLink = z.infer<typeof passwordResetLinkSchema>;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Keeps one kind of link that works once: invites, or password resets.
 *
 * Only a hash of each link's secret is saved, so someone who reads the file can't use what they
 * find there to make an account or change a password.
 */
export class LinkStore<Link extends SavedLink> {
  #saved: JsonFile<Link[]>;
  #beingUsed = new Set<string>(); // link IDs
  #lifetimeMs: number;
  #now: () => number;

  /**
   * @param lifetimeMs how long a new link works
   */
  constructor(saved: JsonFile<Link[]>, lifetimeMs: number, now: () => number = Date.now) {
    this.#saved = saved;
    this.#lifetimeMs = lifetimeMs;
    this.#now = now;
  }

  /**
   * Every link that can still be used.
   */
  list(): Link[] {
    return this.#saved.read().filter((link) => link.expiresAt > this.#now());
  }

  /**
   * Makes a link that works once.
   *
   * @returns the saved link, and the secret that goes in its address. The secret can't be looked up again.
   */
  create(details: Omit<Link, "id" | "tokenHash" | "expiresAt">): { link: Link; token: string } {
    const token = randomBytes(32).toString("base64url");
    const link = {
      ...details,
      id: randomUUID(),
      tokenHash: hashToken(token),
      expiresAt: this.#now() + this.#lifetimeMs,
    } as Link;
    this.#saved.save([...this.list(), link]);
    return { link, token };
  }

  find(token: string): Link | undefined {
    const tokenHash = hashToken(token);
    return this.list().find((link) => link.tokenHash === tokenHash);
  }

  /**
   * Uses up a link. If its work fails, like when an invited username is taken, the link still
   * works so they can try again.
   *
   * @param doWork what the link is for, like making the account
   * @returns what doWork returned, or null if someone is using the same link right now
   */
  async use<Result>(link: Link, doWork: () => Promise<Result>): Promise<Result | null> {
    if (this.#beingUsed.has(link.id) || !this.list().some(({ id }) => id === link.id)) return null;
    this.#beingUsed.add(link.id);
    try {
      const result = await doWork();
      this.cancel(link.id);
      return result;
    } finally {
      this.#beingUsed.delete(link.id);
    }
  }

  /**
   * @returns false if there was no such link
   */
  cancel(id: string): boolean {
    const remaining = this.list().filter((link) => link.id !== id);
    const wasFound = remaining.length < this.list().length;
    if (wasFound) this.#saved.save(remaining);
    return wasFound;
  }
}

export function openInvites(file: string, now?: () => number): LinkStore<InviteLink> {
  return new LinkStore(new JsonFile(file, z.array(inviteLinkSchema), []), INVITE_TTL_MS, now);
}

export function openPasswordResets(file: string, now?: () => number): LinkStore<PasswordResetLink> {
  return new LinkStore(new JsonFile(file, z.array(passwordResetLinkSchema), []), PASSWORD_RESET_TTL_MS, now);
}

/**
 * Makes a link for setting up a new sign-in. It replaces an older one for the same person.
 *
 * @param createdBy an admin; the link stops working if they aren't one anymore
 */
export function createPasswordReset(
  passwordResets: LinkStore<PasswordResetLink>,
  { id: userId, username }: UserRecord,
  createdBy: string,
): { link: PasswordResetLink; token: string } {
  for (const oldLink of passwordResets.list().filter((link) => link.userId === userId))
    passwordResets.cancel(oldLink.id);
  return passwordResets.create({ userId, username, createdBy });
}

/**
 * Builds a link's address. The secret goes after the "#", which browsers never send, so it stays out of any
 * server's logs.
 */
export function buildLinkAddress(origin: string, page: "invite" | "reset-password", token: string): string {
  return `${origin}/${page}#${token}`;
}
