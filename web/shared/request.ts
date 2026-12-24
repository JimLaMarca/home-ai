import type { ErrorResponse } from "../../src/http/protocol.ts";

export type LoginNotice = "session-ended" | "signed-out-everywhere";

/**
 * Sends the browser to the login page.
 *
 * @param returnTo the page to come back to after signing in, like "/ai/"
 * @param notice why, if it's worth telling the person
 */
export function goToLogin(returnTo: string, notice?: LoginNotice): void {
  const query = new URLSearchParams({ next: returnTo, ...(notice ? { notice } : {}) });
  window.location.replace(`/login?${query}`);
}

/**
 * The parts of a server's answer that matter here. The typed clients' answers and fetch's both fit.
 */
type Answer<Reply> = { ok: boolean; status: number; json(): Promise<Reply> };

/**
 * Waits for the server's answer, and reads it.
 *
 * @param request a call with one of the typed clients, like homeApi.me.$get()
 * @throws the server's own message if it fails
 */
export async function readReply<Reply>(request: Promise<Answer<Reply>>): Promise<Reply> {
  const answer = await request;
  if (!answer.ok) throw new Error(await getErrorMessage(answer));
  return answer.json();
}

/**
 * Like readReply, for pages you have to be signed in for. When you aren't anymore, like after signing out
 * everywhere from another device, it goes to the login page.
 */
export async function readSignedInReply<Reply>(request: Promise<Answer<Reply>>): Promise<Reply> {
  const answer = await request;
  goToLoginIfSignedOut(answer);
  return readReply(Promise.resolve(answer));
}

export function goToLoginIfSignedOut({ status }: { status: number }): void {
  if (status === 401) goToLogin(window.location.pathname + window.location.search, "session-ended");
}

/**
 * Pulls the error message out of a failed answer.
 *
 * @returns the server's error message, or "HTTP <status>" if the answer didn't have one
 */
export async function getErrorMessage(answer: Answer<unknown>): Promise<string> {
  try {
    const body = (await answer.json()) as Partial<ErrorResponse>;
    return body.error ?? `HTTP ${answer.status}`;
  } catch {
    return `HTTP ${answer.status}`; // the body wasn't the JSON we expected
  }
}
