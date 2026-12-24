# home-ai

A server for your home: one login, a home page, and apps behind it. It all runs on this computer.

| App | What it is | Where |
|---|---|---|
| [AI](apps/ai/README.md) | A chat assistant that runs on a local model | `/ai/` |
| [Kitchen](apps/kitchen/README.md) | Recipes, meal plans and shopping lists, using [Mealie](https://mealie.io) | port 9925 |

## Running it

### Before you start

- **A Mac.** The AI uses Apple Reminders, and the server status reads the Mac's own numbers.
- **[Node](https://nodejs.org)** 23.6 or newer.
- **A container manager, open and running,** like [OrbStack](https://orbstack.dev), Docker Desktop or
  Colima. Kitchen runs in a container, so open this first, every time. Without it, home-ai starts
  without Kitchen.
- **[Ollama](https://ollama.com), open and running,** for the AI. [Its README](apps/ai/README.md#models)
  says which model to download.

### The first time

```bash
npm install
npm run user -- add <name>   # the first account is an admin
npm run cert                 # HTTPS, needed for Kitchen and for other devices
```

### Every time

```bash
npm start
```

This starts Kitchen and home-ai. **Ctrl+C stops both.** Your recipes stay. If home-ai crashes and leaves
Kitchen running, the next `npm start` picks it up, or stop it with `npm run kitchen:down`.

Settings go in `.env`. Copy `.env.example` to start; it explains each one.

To use the server from other devices, set `HOME_AI_HOST=0.0.0.0`, then install the certificate from
`https://<this computer>.local:4321/ca.crt` once on each device.

| Command | What it does |
|---|---|
| `npm start` | Builds the pages, then starts Kitchen and the server |
| `npm run start-low` | The same, with a lighter AI model |
| `npm run dev` | The same for development, with instant reloads, at http://localhost:5173 |
| `npm run chat` | The AI in the terminal |
| `npm run user` | Accounts: add, remove, passwords, who can open which app |
| `npm run kitchen:up` / `kitchen:down` | Starts and stops only Kitchen, by hand |
| `npm run typecheck` / `npm test` | Checks |

## How login works

You sign in once, on the home page. Every request to an app is then checked on the server: are you
signed in, and are you allowed to open this app?

```bash
npm run user -- apps dani ai,kitchen   # choose what dani can open
npm run user -- list
```

- **Apps inside the server**, like the AI, get the checked username with each request.
- **Apps with their own server**, like Kitchen, sit behind a gateway (`src/gateway`) that makes the
  same check. Mealie keeps its own accounts, so `src/oidc` signs you in to yours automatically.
- **Accounts, passwords and logins** are handled by [Better Auth](https://better-auth.com), a library
  that runs inside this server (`src/auth`). They're in `data/auth.db` on this computer, and nothing
  is sent anywhere. Only our own code calls it: its web addresses aren't open.
- **Signing out at home** locks everything right away.
- **Admins see how the server is doing** on the home page: CPU, memory, disk, battery, and whether
  Ollama and Kitchen are running (`src/server-status`). It only looks, and it needs a Mac: elsewhere,
  the readings it can't take are left out.
- **Changing who can open an app** takes effect on their next click. Making someone an admin reaches
  Kitchen the next time they sign in.

Always open the home page at the computer's `.local` name. Your login doesn't carry over to Kitchen
from `localhost` or an IP address, so you'd have to sign in again.

If the server's name changes, for example when you host it somewhere, set `HOME_AI_PUBLIC_HOST` and
run `npm run cert`, then `npm start` again.

### Adding and removing people

Admins have a **People** page, from the button on the home page:

- **Invite** makes a link to send someone. They pick their own username and password (at least 10
  characters). A link works once, for 7 days, and only on your network. A new device needs the
  certificate from `/ca.crt` first.
- **Edit** chooses which apps someone can open, and whether they're an admin.
- **Reset password** makes a link for picking a new password. It works once, for 1 day. Using it signs
  them out on every other device.
- **Remove** deletes the account and signs them out. Their recipes stay in Kitchen. Nobody invited
  later can take their username, since old logs and Kitchen accounts are found by name.

You can't remove yourself or stop being an admin there, so there's always an admin left. The first
account comes from `npm run user`. If you're locked out yourself, set a new password on this computer:

```bash
npm run user -- passwd <name>
```

To back up the accounts, stop the server and copy `data/`. Keep the copy private: `auth.db` and
`auth.key` together are enough to sign in as anyone.

## How it's organized

```
src/          the home server: login, home page, gateway, app list
web/          the home and login pages; web/shared is for every app's pages
apps/ai/      the AI
apps/kitchen/ Mealie's setup
scripts/      certificates, accounts, development
data/         accounts, logins, Mealie's recipes and photos (never in git)
```

Three rules keep the apps separate. `test/boundaries.test.ts` checks them:

1. The home server uses an app only through that app's `index.ts`.
2. Apps use only these parts of home: `src/config.ts`, `src/auth/`, `src/http/`, `src/server-status/` and
   `web/shared/`.
3. Apps never use each other.

## Add a new app

1. Make `apps/<name>/index.ts`:
   - **To run inside the server,** export a `MountedApp` (`src/http/mounted-app.ts`), with functions
     to start, stop and answer requests. `apps/ai/index.ts` is an example.
   - **To run as its own server,** export an `ExternalApp` (`src/http/external-app.ts`), with its port
     and address. `apps/kitchen/index.ts` is an example.
2. Add it to the list in `src/apps.ts`, with an access rule: `{ kind: "signed-in", app: "<name>" }`.
3. If it has pages, copy `apps/ai/web/vite.config.ts` and `tsconfig.json`, then add them to the
   `build` and `typecheck` scripts and to `scripts/dev.ts`.

Accounts without an app list can open every app, including new ones. For everyone else, turn the new
app on from the People page or with `npm run user -- apps`.

There's also a `public` access rule for pages that need no login. Nothing uses it yet, and the server
hasn't been checked for it, so review that before you do.
