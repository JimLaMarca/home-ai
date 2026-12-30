# home-ai

A server for your home: one login, a home page, and apps behind it. It all runs on this computer.

| App                                     | What it is                                                                                 | Where     |
| --------------------------------------- | ------------------------------------------------------------------------------------------ | --------- |
| [AI](apps/ai/README.md)                 | A chat assistant that runs on a local model                                                | `/ai/`    |
| [Kitchen](apps/kitchen/README.md)       | Recipes, meal plans and shopping lists, using [Mealie](https://mealie.io)                  | port 9925 |
| [Family Hub](apps/family-hub/README.md) | The family calendar and to-dos, using [Family Hub](https://github.com/drench44/family-hub) | port 8138 |

```mermaid
flowchart LR
  browser[Your browser] -->|HTTPS and one login| home[Home server]
  home --> pages[Home, People and login pages]
  home --> ai[AI app]
  home -->|gateway| kitchen[Kitchen]
  home -->|gateway| hub[Family Hub]
  ai --> model[Local model in Ollama]
  ai --> tools[Tool server]
  tools --> kitchen
  tools --> hub
  tools --> mac[Files, Sheets, Reminders, web pages]
```

## Running it

### Before you start

- **A Mac.** The AI uses Apple Reminders, and the server status reads the Mac's own numbers.
- **[Node](https://nodejs.org)** 23.6 or newer.
- **A container manager, open and running,** like [OrbStack](https://orbstack.dev), Docker Desktop or
  Colima. Kitchen and Family Hub run in containers, so open this first, every time. Without it,
  home-ai starts without them.
- **[Ollama](https://ollama.com), open and running,** for the AI. [Its README](apps/ai/README.md#models)
  says which model to download.

### The first time

```bash
npm install
npm run user -- add <name>   # the first account is an admin
npm run cert                 # HTTPS, needed for Kitchen, Family Hub and other devices
```

### Every time

```bash
npm start
```

This starts Kitchen, Family Hub and home-ai. **Ctrl+C stops them all.** Your recipes and to-dos stay. If
home-ai crashes and leaves the others running, the next `npm start` picks them up, or stop them with
`npm run kitchen:down` and `npm run family-hub:down`. The first start takes longer, because it builds
Family Hub.

Settings go in `.env`. Copy `.env.example` to start; it explains each one.

**Updates can install themselves.** With `HOME_AI_AUTO_UPDATE=on`, `npm start` looks for new commits on GitHub's `main`
branch every 5 minutes. It builds a new version next to the running one, waits until nobody has a chat open (a chat
ends 30 minutes after its last message), and then restarts only home-ai, which takes a few seconds. Kitchen and Family
Hub keep running unless the update changes them.

- It only installs versions whose GitHub checks passed. If one doesn't start here, or crashes in its first
  minute, the old one comes back.
- It leaves the folder alone when it isn't on `main`, or has changes or commits of its own.
- Whoever can change `main` can run code on this computer, so protect that GitHub account with two-factor sign-in.
- A change to `.env`, or to `npm start` itself, still needs a restart by hand.

To use the server from other devices, set `HOME_AI_HOST=0.0.0.0`, then install the certificate from
`https://<this computer>.local:4321/ca.crt` once on each device.

| Command                                     | What it does                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `npm start`                                 | Builds the pages, then starts Kitchen, Family Hub and the server         |
| `npm run start-low`                         | The same, with a lighter AI model                                        |
| `npm run dev`                               | The same for development, with instant reloads, at http://localhost:5173 |
| `npm run chat`                              | The AI in the terminal                                                   |
| `npm run user`                              | Accounts: add, remove, passwords, who can open which app                 |
| `npm run kitchen:up` / `kitchen:down`       | Starts and stops only Kitchen, by hand                                   |
| `npm run family-hub:up` / `family-hub:down` | The same for Family Hub                                                  |
| `npm run check` / `typecheck` / `test`      | Checks. GitHub runs them on every pull request too                       |
| `npm run format`                            | Formats the code and fixes what it can                                   |

## How login works

You sign in once, on the home page. Every request to an app is then checked on the server: are you
signed in, and are you allowed to open this app?

```bash
npm run user -- apps dani ai,kitchen,family-hub   # choose what dani can open
npm run user -- list
```

- **Apps inside the server**, like the AI, get the checked username with each request.
- **Apps with their own server**, like Kitchen, sit behind a gateway (`src/gateway`) that makes the
  same check. Mealie keeps its own accounts, so `src/oidc` signs you in to yours automatically.
  Family Hub has no accounts, so the home login is the only one.
- **Accounts, passwords, passkeys and logins** are handled by [Better Auth](https://better-auth.com), a library
  that runs inside this server (`src/auth`). They're in `data/auth.db` on this computer, and nothing
  is sent anywhere. Only our own code calls it: its web addresses aren't open.
- **Signing out at home** locks everything right away.
- **Admins see how the server is doing** on the home page: CPU, memory, disk, battery, and whether
  Ollama, Kitchen and Family Hub are running (`src/server-status`). It only looks, and it needs a Mac: elsewhere,
  the readings it can't take are left out.
- **Changing who can open an app** takes effect on their next click. Making someone an admin reaches
  Kitchen the next time they sign in.

Always open the home page at the computer's `.local` name. Your login doesn't carry over to Kitchen
from `localhost` or an IP address, so you'd have to sign in again.

If the server's name changes, for example when you host it somewhere, set `HOME_AI_PUBLIC_HOST` and
run `npm run cert`, then `npm start` again.

### Signing in with Face ID

Pick **Sign in with Face ID** in the account menu to set it up (it says Touch ID on a Mac, and "a passkey" elsewhere).
After that, the login page has a button for it, and there's nothing to type.

- **Your face or fingerprint never leaves your device.** This server only gets a public key, which is useless to anyone
  who steals it.
- **It only works at one address**, the one in `HOME_AI_PUBLIC_HOST`, so a fake copy of the login page can't use it. If
  that address changes, everyone sets it up again. The device also has to trust this server's certificate.
- **You can only add a device within a day of signing in.** After that, sign in again first.
- **If you lose a device,** remove it from that same window, or have an admin reset your sign-in.

### Adding and removing people

Admins have a **People** page, from the button on the home page:

- **Invite** makes a link to send someone. They pick a username, then set up Face ID or a password (at
  least 10 characters). A link works once, for 7 days, and only on your network. A new device needs the
  certificate from `/ca.crt` first.
- **Edit** chooses which apps someone can open, whether they're an admin, and the phone number that jobs text.
- **Reset sign-in** makes a link for setting up Face ID or a new password. It works once, for 1 day. Using it signs
  them out on every other device, and their old password and passkeys stop working.
- **Remove** deletes the account and signs them out. Their recipes stay in Kitchen. Nobody invited
  later can take their username, since old logs and Kitchen accounts are found by name.

You can't remove yourself or stop being an admin there, so there's always an admin left. The first
account comes from `npm run user`. If you're locked out yourself, either of these gets you back in from this computer:

```bash
npm run user -- passwd <name>   # choose a new password
npm run user -- link <name>     # make a link for setting up Face ID
```

## Backups

Every night at 3, home-ai can put everything it knows in one locked file: accounts, jobs, calendar links, Kitchen,
Family Hub and `.env`. Nothing has to stop for it, and if nothing changed since the last one, it skips the night. Pick
where they go in `.env`, one place or both:

```bash
HOME_AI_DRIVE_BACKUPS="/Volumes/My Drive/home-ai backups"
HOME_AI_CLOUD_BACKUPS="/Users/me/Library/Mobile Documents/com~apple~CloudDocs/home-ai backups"
```

- **The drive comes first.** While it isn't plugged in, backups go to the cloud folder. Once it's back, they move to the
  drive, and leave the cloud folder when they've arrived whole. The server's terminal says so each time.
- **Save the key.** The first backup makes `data/backup.key`. Put what's in it in your password manager. Without it,
  nobody can open the backups, and that includes you.
- **It keeps** the last 14, and the first of each month for a year.
- **If something's wrong**, like a drive that isn't plugged in, admins see it on the home page. It tries again every 10
  minutes. If the Mac was off at 3, it makes the backup once home-ai is back.
- **Not in it:** the chat logs in `logs/`, the folder with files for the AI (`HOME_AI_DOCS`), the AI models, and `certs/`.

macOS may ask if your terminal can use the drive or iCloud Drive the first time. Say yes, or it can't save there.

| Command                     | What it does                           |
| --------------------------- | -------------------------------------- |
| `npm run backup`            | Makes one now, even if nothing changed |
| `npm run restore -- <file>` | Puts one back. Stop home-ai first      |

To move to a new Mac, get the code, run `npm install`, and restore the newest file. It asks for the key. Then run
`npm run cert` if you use it, and `npm start`. If there was something here already, restoring moves it to
`before-restore/`. That isn't locked, so delete it once everything works.

## Your own calendar

Everyone can add their own calendar, next to the family one. Pick **My calendar** in the account menu, or tap the
calendar icon at the top of Family Hub, and paste its private link. The dialog says where to find it.

- **At first, only you see it:** in your own chat, and in job texts that go to just you. Texts are sent from Messages
  on this server's Mac, so whoever runs it can read them there.
- **Turn on "Show on Family Hub"** and everyone who can open Family Hub sees it there, in their chat, and in any
  job's text. Turning it off works right away.
- Only you can add, share or remove yours, not even an admin can. Chat logs
  don't have the AI's answers or your events in them, but they do have what it searched for, like "dentist", and
  admins can read everyone's logs.
- A link is for one calendar. If you have several in Google, events on the others don't show up.
- It's read-only, and checked every 5 minutes while someone uses it. Google itself can take hours to pass on a change.

The links are in `data/personal-calendars.json`. Treat that file like passwords: anyone with a link can read that
calendar.

## How it's organized

```
src/          the home server: login, home page, gateway, app list
web/          the home and login pages; web/shared is for every app's pages
apps/ai/      the AI
apps/kitchen/ Mealie's setup
apps/family-hub/ Family Hub's setup
scripts/      certificates, accounts, development
data/         accounts, logins, recipes and photos, to-dos (never in git)
```

Everything the pages ask for goes through one API (`src/home.ts`), built with [Hono](https://hono.dev). It checks who
you are, what you sent and how big it is before any route runs. Each feature has one short file with its routes, like
`src/people/people-routes.ts`, and the pages get their types straight from them (`web/shared/home-client.ts`).

Three rules keep the apps separate. `test/boundaries.test.ts` checks them:

1. The home server uses an app only through that app's `index.ts`.
2. Apps use only these parts of home: `src/config.ts`, `src/auth/`, `src/calendars/`, `src/containers/`,
   `src/files/`, `src/http/`, `src/server-status/`, `src/weather/` and `web/shared/`.
3. Apps never use each other.

## Add a new app

1. Make `apps/<name>/index.ts` with a function that describes the app: its ID, name, address, and how it runs.
   - **Inside the server:** return a `MountedAppEntry` (`src/http/app-entry.ts`). Its `start()` gives back Hono routes,
     which are only reached by people who may open the app. `apps/ai/index.ts` is an example.
   - **As its own server:** return an `ExternalAppEntry`, with its port and address. `apps/kitchen/index.ts` is an
     example, and `apps/family-hub/index.ts` is one without accounts. If it runs in a container, fill in `container`,
     and `npm start`, the server status and the nightly backup include it. `refreshedRows` is for data it gets again by
     itself, so that doesn't count as a change.
2. Add it to the list in `src/apps.ts`.
3. If it has pages, copy `apps/ai/web/vite.config.ts` and `tsconfig.json`, then add them to the
   `build` and `typecheck` scripts and to `scripts/dev.ts`.

Accounts without an app list can open every app, including new ones. For everyone else, turn the new
app on from the People page or with `npm run user -- apps`.

To give the AI a new tool, see [its README](apps/ai/README.md#add-a-tool).

## Hosting it on a real domain

Put something that handles HTTPS in front, like [Caddy](https://caddyserver.com) or a Cloudflare Tunnel, and let it be
the only way in. Each app gets a name of its own, and the proxy sends each name to a port on this computer:

| Name                  | Goes to                 |
| --------------------- | ----------------------- |
| `home.example.com`    | `http://127.0.0.1:4321` |
| `kitchen.example.com` | `http://127.0.0.1:9925` |
| `family.example.com`  | `http://127.0.0.1:8138` |

Then fill in the proxy settings in `.env`, which `.env.example` explains. The proxy has to pass on the name people typed
(the `Host` header), which both do by default. Kitchen looks up `home.example.com` like everyone else, so this computer
has to be able to open that address too.

With a Cloudflare Tunnel, there's no port to open on your router, and `npm start` runs it for you:

```bash
brew install cloudflared
cloudflared tunnel login                              # pick your domain
cloudflared tunnel create home-ai                     # prints the ID for HOME_AI_TUNNEL
cloudflared tunnel route dns home-ai home.example.com # once for each name
```

Other sites can use the same domain. The login cookie only goes to these three names, one at a time.

**Passwords don't work there.** With `HOME_AI_BEHIND_PROXY=on`, only passkeys sign people in, since anyone on the
internet can reach the login page. Passkeys from the old address don't carry over, so everyone needs a link to set one
up: make your own with `npm run user -- link <name>`, then the others' from the People page.

**When the internet is down**, set `HOME_AI_LOCAL_PORT` to keep a way in from your own network, at
`https://<this Mac's name>.local:<port>`. Passwords work there, so set one with `npm run user -- passwd <name>`. A reset
link removes it again. It has home and the AI. Kitchen and Family Hub need the internet.
