import path from "node:path";
import { normalizeUsername } from "../src/auth/account-rules.ts";
import { openAccountDatabase } from "../src/auth/account-database.ts";
import { openPersonalCalendars } from "../src/calendars/open-calendars.ts";
import { describeApps as listApps } from "../src/apps.ts";
import { config, getHomeOrigin } from "../src/config.ts";
import { promptHidden } from "../src/auth/prompt-hidden.ts";
import { buildLinkAddress, createPasswordReset, openPasswordResets } from "../src/people/one-time-links.ts";
import { removePerson } from "../src/people/remove-person.ts";
import { UserError, UserStore } from "../src/auth/users.ts";

const HELP = `Manages accounts. Changes count right away, even while the server is running.

npm run user -- add <name>                 make an account. The first one is an admin
                                           (--admin makes another, --apps=ai allows only some apps)
npm run user -- passwd <name>              choose a new password, which signs them out everywhere
npm run user -- link <name>                make a link for setting up a passkey (or a password). Using it
                                           replaces how they signed in before
npm run user -- signout <name>             sign them out everywhere
npm run user -- admin <name> on|off        make someone an admin, or not
npm run user -- apps <name> ai,kitchen     choose which apps they can open ("none" for none)
npm run user -- email <name> <address>     the address apps like Kitchen see ("none" removes it)
npm run user -- remove <name>              delete an account
npm run user -- list                       show the accounts

You type passwords when asked, so they stay out of your terminal's history.`;

const users = new UserStore(await openAccountDatabase(config.dataDir));
const calendars = openPersonalCalendars();
const apps = listApps();
const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const appsFlag = [...flags].find((flag) => flag.startsWith("--apps="))?.slice("--apps=".length);
const [command, name, extra] = args.filter((arg) => !arg.startsWith("--"));

async function askNewPassword(): Promise<string> {
  const first = await promptHidden("New password: ");
  const second = await promptHidden("Type it again: ");
  if (first !== second) throw new UserError("The passwords didn't match. Nothing was changed.");
  return first;
}

/**
 * Reads a list like "ai,kitchen", refusing names that aren't apps here.
 *
 * @param list app IDs separated by commas, or "none"
 */
function parseApps(list: string | undefined): string[] {
  const appIds = apps.map((app) => app.id);
  const usage = `List apps like "${appIds.join(",")}", or "none".`;
  if (!list) throw new UserError(usage);
  if (list === "none") return [];
  const chosen = [...new Set(list.split(",").map((id) => id.trim().toLowerCase()))];
  const unknown = chosen.filter((id) => !appIds.includes(id));
  if (unknown.length > 0) throw new UserError(`No app called "${unknown.join('", "')}". ${usage}`);
  return chosen;
}

/**
 * Says which apps a user can open, like "ai, kitchen" or "every app".
 */
function describeApps(allowed: string[] | undefined): string {
  if (!allowed) return "every app";
  return allowed.join(", ") || "no apps";
}

function needName(): string {
  if (!name) throw new UserError(`Usage: npm run user -- ${command} <name>`);
  return name;
}

try {
  switch (command) {
    case "add": {
      const username = needName();
      if (flags.has("--apps")) throw new UserError("Write it as --apps=ai,kitchen");
      const allowedApps = appsFlag === undefined ? undefined : parseApps(appsFlag);
      const user = await users.add(username, await askNewPassword(), flags.has("--admin"), allowedApps);
      console.log(
        `Added ${user.username}${user.admin ? " (admin)" : ""}. They can sign in now, and open ${describeApps(user.apps)}.`,
      );
      break;
    }
    case "passwd": {
      const username = needName();
      if (!(await users.get(username))) throw new UserError(`No user "${username}".`);
      await users.setPassword(username, await askNewPassword());
      console.log(`Changed the password for ${username} and signed them out everywhere.`);
      break;
    }
    case "link": {
      const user = await users.get(needName());
      if (!user) throw new UserError(`No user "${name}".`);
      const sender = user.admin ? user : (await users.list()).find(({ admin }) => admin); // links are from an admin
      if (!sender) throw new UserError("There's no admin. Make someone one first: npm run user -- admin <name> on");
      const passwordResets = openPasswordResets(path.join(config.dataDir, "password-resets.json"));
      const { token } = createPasswordReset(passwordResets, user, sender.username);
      console.log(`${buildLinkAddress(getHomeOrigin(), "reset-password", token)}\n`);
      console.log(`It works once, for a day. Anyone who has it can sign in as ${user.username}, so keep it private.`);
      break;
    }
    case "signout":
      await users.signOutEverywhere(needName());
      console.log(`Signed ${name} out on every device.`);
      break;
    case "admin": {
      const username = needName();
      if (extra !== "on" && extra !== "off") throw new UserError("Usage: npm run user -- admin <name> on|off");
      await users.setAdmin(username, extra === "on");
      console.log(`${username} is ${extra === "on" ? "now an admin" : "no longer an admin"}.`);
      break;
    }
    case "apps": {
      const username = needName();
      const allowedApps = parseApps(extra);
      await users.setApps(username, allowedApps);
      console.log(`${username} can now open ${describeApps(allowedApps)}.`);
      break;
    }
    case "email": {
      const username = needName();
      if (!extra) throw new UserError('Usage: npm run user -- email <name> <address>, or "none" to remove it');
      await users.setEmail(username, extra === "none" ? undefined : extra);
      console.log(extra === "none" ? `Removed ${username}'s address.` : `${username}'s address is now ${extra}.`);
      break;
    }
    case "remove":
      await removePerson(users, calendars, normalizeUsername(needName()));
      console.log(`Removed ${name}.`);
      break;
    case "list": {
      const all = await users.list();
      if (all.length === 0) console.log("No users yet. Add one: npm run user -- add <name>");
      for (const user of all) {
        console.log(
          `${user.username.padEnd(20)} ${(user.admin ? "admin" : "").padEnd(6)} created ${user.createdAt.slice(0, 10)}  ${describeApps(user.apps)}`,
        );
      }
      break;
    }
    default:
      console.log(HELP);
      process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
