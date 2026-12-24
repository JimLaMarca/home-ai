import { saveSecret } from "./env-file.ts";

const TOKEN_NAME = "home-ai";

/**
 * Something to tell the person running the command, not a bug.
 */
export class ConnectError extends Error {}

type MealieUser = { username: string; admin: boolean; tokens?: { id: number; name: string }[] | null };

/**
 * Signs in to Mealie as the AI's own account, makes a token for it, and saves the token in .env.
 * Tokens from earlier runs are removed, so only the newest one works.
 *
 * @param mealieUrl Mealie itself, not the gateway, which refuses passwords
 * @throws ConnectError if Mealie is off, the password is wrong, or the account is an admin
 */
export async function connectAiAccount(options: {
  mealieUrl: string;
  username: string;
  password: string;
  envFile: string;
}): Promise<void> {
  const { mealieUrl, username, password, envFile } = options;
  const login = await callMealie(`${mealieUrl}/api/auth/token`, {
    method: "POST",
    body: new URLSearchParams({ username, password }),
  });
  if (login.status === 401)
    throw new ConnectError(
      `Mealie didn't accept that password for "${username}". Check that the account exists, then try again.`,
    );
  if (login.status === 423)
    throw new ConnectError(
      `Mealie locked "${username}" after too many wrong passwords. Unlock it in Kitchen's user settings.`,
    );
  if (!login.ok) throw new ConnectError(`Mealie answered ${login.status} when signing in.`);
  const { access_token: signInToken } = (await login.json()) as { access_token: string };
  const headers = { authorization: `Bearer ${signInToken}`, "content-type": "application/json" };

  const user = (await (await callMealie(`${mealieUrl}/api/users/self`, { headers })).json()) as MealieUser;
  if (user.admin)
    throw new ConnectError(
      `"${username}" is an admin in Kitchen. Turn that off first: the AI shouldn't be able to manage accounts.`,
    );

  const created = await callMealie(`${mealieUrl}/api/users/api-tokens`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: TOKEN_NAME }),
  });
  if (!created.ok) throw new ConnectError(`Mealie answered ${created.status} when making the token.`);
  const { token } = (await created.json()) as { token: string };
  saveSecret(envFile, {
    name: "HOME_AI_KITCHEN_TOKEN",
    value: token,
    comment: "Lets the AI use Kitchen. Made by `npm run kitchen:connect-ai`.",
  });

  // The new one is saved, so the old ones can go.
  for (const oldToken of user.tokens?.filter((existing) => existing.name === TOKEN_NAME) ?? []) {
    await callMealie(`${mealieUrl}/api/users/api-tokens/${oldToken.id}`, { method: "DELETE", headers });
  }
}

async function callMealie(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ConnectError("Couldn't reach Kitchen. Start it with `npm run kitchen:up`.");
  }
}
