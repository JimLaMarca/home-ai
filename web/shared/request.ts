// How every page talks to the server, and what happens when you're signed out.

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
 * Pulls the error message out of a failed response, falling back to the HTTP status.
 *
 * @returns the server's error message, or "HTTP <status>" if the reply didn't have one
 */
export async function getErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Partial<ErrorResponse>;
    return body.error ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`; // the body wasn't the JSON we expected
  }
}

/**
 * Throws the server's error message. A 401 also goes to the login page, like after signing out
 * everywhere from another device, or when a session expires.
 */
export async function throwResponseError(response: Response): Promise<never> {
  const message = await getErrorMessage(response);
  if (response.status === 401) goToLogin(window.location.pathname + window.location.search, "session-ended");
  throw new Error(message);
}

/**
 * Sends a request to the server.
 *
 * @returns the parsed JSON reply
 * @throws the server's error message if the request fails
 */
export async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
  });
  if (!response.ok) await throwResponseError(response);
  return (await response.json()) as T;
}

/**
 * A POST with an empty JSON body, for actions that don't need any input.
 */
export function postAction<T>(path: string): Promise<T> {
  return requestJson<T>(path, { method: "POST", body: "{}" });
}
