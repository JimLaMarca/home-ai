# Family Hub

The family calendar and to-dos on one screen. It's [Family Hub](https://github.com/drench44/family-hub),
running in Docker, with your home login in front of it.

`npm start` starts it and Ctrl+C stops it, along with the rest of home-ai. To do it by hand:

```bash
npm run family-hub:up     # start it, or apply changed settings
npm run family-hub:down   # stop it; your to-dos stay
```

The first start builds it, which takes a minute or two and needs the internet.

## Showing your calendar

1. On a computer, open Google Calendar's settings and pick the calendar on the left.
2. Under **Integrate calendar**, copy **Secret address in iCal format**.
3. Add it to `.env`: `HOME_AI_FAMILY_CALENDAR_LINK=<the address>`. Then restart home-ai.

This only reads that one calendar, and can't change it. Google can take a while to pass on new events.

**Treat the address like a password:** anyone who has it can read the calendar. If it gets out, use
**Reset** next to it in Google Calendar and put the new one in `.env`.

## People's own calendars

Everyone can add their own calendar with the icon next to the house, and choose to show it here (see "Your own
calendar" in the main README). Those events have the person's name on them. The gateway adds them on the way to the
browser, so Family Hub never gets the links. It needs a family calendar too, or Family Hub hides its calendar.

## Holidays

US holidays, from Google's public calendar, are on by default here, in chat and in jobs. For another country, set
`HOME_AI_HOLIDAYS_LINK` in `.env` to that calendar's public iCal address, or to `off` for none. Then restart home-ai.

## Weather and room temperatures

Both are off until you add them to `.env`. Then restart home-ai.

- **Weather:** set `HOME_AI_WEATHER_LOCATION` to your latitude and longitude, like `40.71, -74.01`. In
  Google Maps, right-click your home to copy them. The forecast comes from
  [Open-Meteo](https://open-meteo.com), which is free and needs no account. They get your location
  rounded to about half a mile. It updates every 5 minutes.
- **Govee sensors:** in the Govee Home app, go to your profile, tap the gear, then **Apply for API Key**.
  Govee emails it to you. Set it as `HOME_AI_GOVEE_KEY`. Every sensor with a temperature or humidity
  shows up under its name in the Govee app, and updates every 5 minutes. One named "Outside" is left off
  the card. A sensor has to reach Govee's cloud to show up, so a Bluetooth-only one needs a Govee
  gateway.

The `feeds/` folder fetches both, in a container of its own (`family-hub-feeds`). It only reads from
Govee, but the key itself could control your devices, so treat it like a password.

If a card says "unavailable", see why with `docker logs family-hub-feeds`.

## To-dos

The AI adds to the shared **To-Do** list, with a name in front: "Jim: Wash the car". Things stay there
until someone checks them off, here or by asking the AI.

The list on each person's own card is for chores. A one-time chore there only shows on its day, and is
gone the next day even if nobody did it.

## On a wall screen

Open `https://<this computer>.local:8138/?kiosk=1`. That adds an on-screen keyboard. The login lasts 30
days, then someone has to sign in again.

## How it's protected

Family Hub has no login of its own, so there are two checks in front of it:

- **The gateway** on port 8138 is the only way in from other devices. It checks the home login on every
  request, like for Kitchen.
- **`guard.py`** runs in the container. Family Hub also answers on this computer (`127.0.0.1:8137`),
  where a website you have open could try to reach it. The guard refuses those requests. It also keeps
  the calendar's private address out of error messages.

Everyone who can open Family Hub can change everything in it, including its settings. Choose who that is
on the People page.

The weather and Govee container has no way in from outside, and Family Hub never gets the Govee key.

Leave iCloud off in its settings. It wants an Apple app password, which opens more than one calendar.

## Backups

Everything is in `data/family-hub/`, including the calendar's private address. home-ai's
[nightly backup](../../README.md#backups) has it. To make a copy by hand, stop it first:

```bash
npm run family-hub:down
cp -R data/family-hub ~/family-hub-backup
npm run family-hub:up
```

## Updating Family Hub

It stays on one exact version. To update, read what changed on GitHub, back up, then put the new
version's number in `context` and `image` in `docker-compose.yml` and run `npm run family-hub:up`. If the
house icon disappears, update `topBarSelector` in `index.ts`.
