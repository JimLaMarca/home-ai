import { useCallback, useEffect, useState } from "react";
import type {
  AuthStatus,
  ChangePersonRequest,
  CreatedLink,
  CreateInviteRequest,
  PeopleList,
} from "../../../src/http/protocol.ts";
import { requestJson } from "../../shared/request";

/**
 * Everything the admin page can do. Each one throws the server's message if it fails.
 */
export type PeopleActions = {
  changePerson: (username: string, change: ChangePersonRequest) => Promise<void>;
  removePerson: (username: string) => Promise<void>;
  signOutPerson: (username: string) => Promise<void>;
  createPasswordReset: (username: string) => Promise<CreatedLink>;
  createInvite: (invite: CreateInviteRequest) => Promise<CreatedLink>;
  cancelInvite: (id: string) => Promise<void>;
};

function getPersonPath(username: string): string {
  return `/api/people/${encodeURIComponent(username)}`;
}

/**
 * Goes to the home page if you aren't an admin anymore, like when another admin changed it while
 * this page was open.
 */
async function leaveIfNotAdmin(): Promise<void> {
  const status = await requestJson<AuthStatus>("/api/auth");
  if (!status.admin) window.location.replace("/");
}

/**
 * Loads the accounts and invites, and keeps them up to date after each change.
 */
export function usePeople(): { list: PeopleList | null; error: string | null; actions: PeopleActions } {
  const [list, setList] = useState<PeopleList | null>(null);
  const [error, setError] = useState<string | null>(null);

  const updateList = useCallback(async (path: string, method = "GET", body?: unknown) => {
    try {
      setList(await requestJson<PeopleList>(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));
    } catch (requestError) {
      await leaveIfNotAdmin();
      throw requestError;
    }
  }, []);

  useEffect(() => {
    updateList("/api/people").catch((requestError: Error) => setError(requestError.message));
  }, [updateList]);

  const actions: PeopleActions = {
    changePerson: (username, change) => updateList(getPersonPath(username), "POST", change),
    removePerson: (username) => updateList(getPersonPath(username), "DELETE"),
    signOutPerson: (username) => updateList(`${getPersonPath(username)}/sign-out`, "POST", {}),
    createPasswordReset: async (username) => {
      await updateList("/api/people"); // first, so someone who isn't an admin anymore goes home
      return requestJson<CreatedLink>(`${getPersonPath(username)}/reset-password`, { method: "POST", body: "{}" });
    },
    createInvite: async (invite) => {
      await updateList("/api/people"); // first, so someone who isn't an admin anymore goes home
      const created = await requestJson<CreatedLink>("/api/invites", { method: "POST", body: JSON.stringify(invite) });
      await updateList("/api/people").catch(() => {}); // the link matters more than the list
      return created;
    },
    cancelInvite: (id) => updateList(`/api/invites/${id}`, "DELETE"),
  };
  return { list, error, actions };
}
