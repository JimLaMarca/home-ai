# Kitchen

Recipes, meal plans and shopping lists. Kitchen is [Mealie](https://docs.mealie.io), running in
Docker, with your home login in front of it.

```bash
npm run kitchen:up     # start it, or apply changed settings
npm run kitchen:down   # stop it; your recipes stay
```

The first `kitchen:up` adds a login secret to `.env`. Restart the home server afterwards.

## How it's protected

Mealie only accepts connections from this computer (`127.0.0.1:9000`). Everyone else goes through the
home server's gateway on port 9925, which checks the home login on every request. Home admins are
admins in Mealie too.

Signing in with a Mealie password is blocked at the gateway, so other devices can only use the home
login. Mealie itself still accepts passwords on this computer, which helps if the home login ever
breaks: see `ALLOW_PASSWORD_LOGIN` in `docker-compose.yml`.

**Signing out inside Mealie signs you straight back in,** because you're still signed in at home. To
really sign out, use the home page.

The house icon at the top left goes back to the home page. The gateway adds it, so Mealie itself is
unchanged.

Mealie's phone apps can't get through the gateway. Use the website instead.

## Letting the AI use Kitchen

The AI has its own Mealie account, so it can't manage accounts and you can see what it added.

1. In Kitchen, as an admin, open `/admin/manage/users` and create a user named `home-ai`. Use the same
   group and household as yours, a made-up email like `home-ai@home.local`, and a strong password. Leave
   every permission off.
2. Run `npm run kitchen:connect-ai` and type that password. It saves a token in `.env`, not the
   password.
3. Restart the home server.

Run it again any time to replace the token. To disconnect the AI, delete the account in Kitchen.

## Importing the Food Planner

`import/food-planner.json` has 73 recipes from the Google Sheet. The import needs a token from your
Mealie account. The recipes will belong to that account.

1. In Kitchen, open your profile, choose to edit it, and turn on **Show advanced features**.
2. Open **API Tokens** on your profile, name the token `import`, and choose **Generate**.
3. Add it to `.env` as `MEALIE_API_TOKEN=<the token>`.

```bash
npm run kitchen:import              # shows what it would do
npm run kitchen:import -- --apply   # does it
```

Recipes with a link are read from the web page, with your own list kept as a note. If a page can't be
read, your list becomes the ingredients. Running it again skips what's done and finishes what isn't.
It never touches a recipe someone else made.

Afterwards, delete the token in Mealie and take it out of `.env`. It can do anything your account can.

## Backups

Everything is in `data/kitchen/`, including the photos. To back it up, stop Kitchen first so the
database isn't being written to:

```bash
npm run kitchen:down
cp -R data/kitchen ~/kitchen-backup
npm run kitchen:up
```

## Updating Mealie

Back up, change the version in `docker-compose.yml`, and run `npm run kitchen:up`. Read Mealie's
release notes first. If the house icon disappears, Mealie changed its top bar: update `topBarSelector` in
`index.ts`.
