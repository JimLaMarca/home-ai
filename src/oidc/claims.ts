import { getStandInEmail, type UserRecord } from "../auth/users.ts";

/**
 * What an app is told about someone who signs in.
 */
export type UserClaims = {
  sub: string;
  preferred_username: string;
  name: string;
  email: string;
  email_verified: boolean;
  groups: string[];
};

/**
 * Builds what an app is told about a user. Admins at home are admins in the app too.
 *
 * @param appId the app they're signing in to. Its groups are "<app>" and "<app>-admin".
 */
export function buildClaims(user: UserRecord, appId: string): UserClaims {
  return {
    sub: user.username,
    preferred_username: user.username,
    name: user.username,
    email: user.email ?? getStandInEmail(user.username), // apps insist on an address
    email_verified: true, // only whoever runs this server can set it
    groups: user.admin ? [appId, `${appId}-admin`] : [appId],
  };
}
