// `npm run user -- <command>`: manage web UI accounts. Changes take effect immediately, even
// while the server is running.
//
//   npm run user -- add <name>       create an account (asks for the password); the first
//                                    account is an admin. Add --admin to make another one, or
//                                    --apps=ai to allow only some apps.
//   npm run user -- passwd <name>    change a password (signs that user out everywhere)
//   npm run user -- signout <name>   sign a user out on every device
//   npm run user -- admin <name> on|off   let a user see everyone's run logs, or not
//   npm run user -- apps <name> ai,kitchen   choose which apps a user can open ("none" for none)
//   npm run user -- email <name> <address>   set the address apps like Kitchen see ("none" removes it)
//   npm run user -- remove <name>    delete an account
//   npm run user -- list             show accounts
//
// Passwords are typed at a hidden prompt, never as an argument, so they stay out of your shell
// history and the process list.

import path from "node:path";
import { apps } from "../src/apps.ts";
import { config } from "../src/config.ts";
import { UserError, UserStore } from "../src/auth/users.ts";

const users = new UserStore(path.join(config.dataDir, "users.json"));
const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const appsFlag = [...flags].find((flag) => flag.startsWith("--apps="))?.slice("--apps=".length);
const [command, name, extra] = args.filter((arg) => !arg.startsWith("--"));

// Piped input (scripts, tests) is read once and handed out a line per prompt.
let pipedLines: string[] | null = null;
async function nextPipedLine(): Promise<string> {
  if (!pipedLines) {
    let text = "";
    for await (const chunk of process.stdin) text += String(chunk);
    pipedLines = text.split(/\r?\n/);
  }
  return pipedLines.shift() ?? "";
}

/**
 * Reads a line without echoing it. Falls back to a plain line when input is piped.
 *
 * @param question the prompt to show, like "New password: "
 * @returns what was typed
 */
async function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    process.stdout.write(question + "\n");
    return nextPipedLine();
  }
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve) => {
    let value = "";
    const handleKeypress = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\r" || character === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", handleKeypress);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (character === "\u0003") {
          process.stdout.write("\n");
          process.exit(130); // Ctrl+C
        }
        if (character === "\u007f" || character === "\b") value = value.slice(0, -1); // backspace
        else value += character;
      }
    };
    stdin.on("data", handleKeypress);
  });
}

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
      console.log(`Added ${user.username}${user.admin ? " (admin)" : ""}. They can sign in now, and open ${describeApps(user.apps)}.`);
      break;
    }
    case "passwd": {
      const username = needName();
      if (!(await users.get(username))) throw new UserError(`No user "${username}".`);
      await users.setPassword(username, await askNewPassword());
      console.log(`Changed the password for ${username} and signed them out everywhere.`);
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
      await users.remove(needName());
      console.log(`Removed ${name}.`);
      break;
    case "list": {
      const all = await users.list();
      if (all.length === 0) console.log("No users yet. Add one: npm run user -- add <name>");
      for (const user of all) {
        console.log(`${user.username.padEnd(20)} ${(user.admin ? "admin" : "").padEnd(6)} created ${user.createdAt.slice(0, 10)}  ${describeApps(user.apps)}`);
      }
      break;
    }
    default:
      console.log("Usage: npm run user -- add|passwd|signout|remove <name> | admin <name> on|off | apps <name> <apps> | email <name> <address> | list");
      process.exitCode = command ? 1 : 0;
  }
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
