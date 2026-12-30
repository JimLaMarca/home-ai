# Kitchen

Recipes, meal plans and shopping lists. Kitchen is [Mealie](https://docs.mealie.io), running in
Docker, with your home login in front of it.

`npm start` starts it and Ctrl+C stops it, along with the rest of home-ai. A container manager like OrbStack
has to be running first. To do it by hand:

```bash
npm run kitchen:up     # start it, or apply changed settings
npm run kitchen:down   # stop it; your recipes stay
```

The first start adds a login secret to `.env`.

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

## Backups

Everything is in `data/kitchen/`, including the photos. home-ai's [nightly backup](../../README.md#backups) has it. To
make a copy by hand, stop Kitchen first so the database isn't being written to:

```bash
npm run kitchen:down
cp -R data/kitchen ~/kitchen-backup
npm run kitchen:up
```

## Updating Mealie

Back up, change the version in `docker-compose.yml`, and run `npm run kitchen:up`. Read Mealie's
release notes first. If the house icon disappears, Mealie changed its top bar: update `topBarSelector` in
`index.ts`.
