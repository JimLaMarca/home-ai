# AI

A chat assistant that runs on this computer, using a local model through Ollama. Admins can also start a chat with
[Claude Haiku](#using-haiku), which doesn't. It's written from scratch, without an agent framework.

- `harness/` runs the conversation: it sends messages to the model, runs the tools it asks for, and
  writes a log.
- `tools/` has one file per tool. Most run in a separate program (`harness/tool-server.ts`), over MCP.
- `jobs/` writes and sends texts on a schedule.
- `api/` and `web/` are the web version. `cli.ts` is the terminal one (`npm run chat`).
- `rules.example.md` has instructions for the model, such as "look in Kitchen first". Everyone's chats get them. To write
  your own, copy it to `data/rules.md`, which stays out of git.

## Good to know

- **Changes need your OK.** A tool that changes something, like adding groceries, shows a card and
  waits for you to approve it. You can also type what to change, like "I already have garlic, add the
  rest", and it comes back with a new version.
- **Links need your OK too, unless you typed them.** Opening a link sends its address to that site, and hidden
  text on a page could trick the AI into putting something private in one. Links you type in the chat open
  right away. For any other, like one from a sheet, you see the full address first.
- **Tools only reach what you list.** The sheets, Reminders lists and folder it can use are set in
  `.env`. Only admins can have it read files and sheets.
- **"How's the server doing?"** works for admins only (`check_server`). It runs a few fixed commands
  and can't change anything.
- **Stop** cancels whatever it's working on, even from a page opened partway through. An approval
  nobody answers in 5 minutes ends the turn without making the change.
- **Logs** are in `logs/`, and are deleted after 30 days. You see your own, and admins see everyone's.
- **Recipes and meal plans** come from Kitchen. Only people who can open Kitchen get those tools. The
  AI can add recipes from a link, and edit the ones you have (ingredients, steps, notes, servings, times and name), but can't delete recipes or take meals
  off the plan. Edits change the recipe itself unless you ask for a copy. The Changes tab keeps the
  old lines for as long as the logs.

- **To-dos** go on the shared list in Family Hub, with the person's name in front. Only people who can
  open Family Hub get those tools. The AI can read the list, add to it and check things off, but can't
  delete anything. You approve each change, and can bring back what's checked off in Family Hub for 30 days.

## Add a tool

Copy `tools/get-time.ts` and add yours to `tools/index.ts`. Everything about a tool is in that one place:

- `access` says who gets it: everyone, admins, or people who can open an app. It's required.
- `haiku` says which switch lets Haiku use it, or `"always"` or `"never"`. It decides what may leave this computer, so
  it's required too.
- `changesThings: true` makes it wait for the user's OK. Give it a `title` too, which is the question on the card, and a
  `preview` to show exactly what would change, like in `tools/edit-recipe.ts`.
- `jobLabel` lets jobs use it. Only for tools that read.

`test/tools/access.test.ts` lists who gets what, so add yours there as well.

## Using Kitchen

Connect it once, as described in the [Kitchen README](../kitchen/README.md#letting-the-ai-use-kitchen).
Then you can say things like:

- "I want tomato and mozzarella salad for dinner Friday"
- "What's for dinner this week?"
- "Add this week's food to my grocery list"
- "Add this recipe to my dinners: <link>"
- "Swap the heavy cream for yogurt in Butter Chicken"

## Using Family Hub

It needs no setup. Say things like:

- "Add wash the car to my to-dos"
- "Add pay the electric bill to Dani's to-dos"
- "What's on the to-do list?"
- "I washed the car, check it off"

## Your calendar

The AI can read the family calendar on Family Hub, up to a year ahead. It can't change it. Only people who can
open Family Hub can ask about it. Try:

- "What's on this weekend?"
- "Any conflicts this week?"
- "When's the next dentist appointment?"

If you added your own calendar, the AI reads that too, and so do jobs that text only you, once your phone number is on
the People page. A text to several people only uses calendars that everyone can see on Family Hub.

## Weather and house temperature

The AI can look up the forecast for the next 14 days (open-meteo.com), severe weather alerts, and the Govee
sensors on Family Hub. The weather needs `HOME_AI_WEATHER_LOCATION`. Try:

- "When is it going to rain next?"
- "How much snow are we getting Tuesday?"
- "How warm is the house?"

## Jobs: texts on a schedule

A job is a text that home-ai writes and sends on a schedule. Each one is a schedule plus instructions in your own
words, like you'd ask the AI. The AI looks up what it needs and writes the text. It can use the calendar, calendar
conflicts, to-dos, the weather, severe weather alerts, room temperatures, Kitchen, groceries and your sheets.

There are no jobs to start with. To set one up:

1. On the **People** page, edit yourself and add your phone number. Only people with a number there, or in
   `HOME_AI_TEXT_PEOPLE` in `.env`, can get texts.
2. Press **Add job** in the **Jobs** tab, or ask the AI for one. For a weekly briefing, pick
   Monday at 7 AM and use instructions like these:

   ```text
   Write a briefing for the next 7 days, in this order:
   1. Calendar conflicts. Start each one with 🚨
   2. Calendar events
   3. Open to-dos
   4. Weather, always last: severe weather alerts with their times, each starting with ⚠️, then a short summary of the forecast
   ```

3. See what it would say, without sending it: `npm run jobs -- preview "weekly briefing"`
4. Press **Send now**. The first time, the Mac asks whether to let it use Messages. Click **Allow**.

Only admins can see, add, change or delete jobs. When the AI makes a change, it shows a card first:

- "Next time you run the weekly briefing, include that the plumber comes Tuesday"
- "Always include what's for dinner that week"
- "Put the weather first in the weekly briefing"
- "Send it to Dani too"
- "Every Friday at 5, text me what's on the grocery list"
- "Next Friday at 9, text me my to-dos"
- "Every Thursday at 8, text me what's new on https://example.com/blog, with links"
- "What jobs do we have?"

Good to know:

- The Mac has to be on, awake and signed in to iMessage. If it was asleep, the text goes out when it wakes up, up
  to 4 hours late. After that, that one is skipped.
- Texts go out without asking you, but the AI can't pick a phone number, and it never sees them.
- While writing a text, the AI can only read.
- **Web pages:** a job can only open the addresses written in its own instructions, and not the pages those link to.
  Links that aren't in the instructions or on a page it read are taken out of the text. It can't read pages that need
  a login or JavaScript.
- **After the first text about a page, you only hear what's new on it.** For everything, ask for that in the
  instructions, like "list all the donors". Previews don't count as a text, and renaming a job starts it over.
  To do this, it keeps a few KB of codes for each page, not the text, and deletes them after 8 days.
- Code finds the conflicts, since the AI slips up comparing times. Back-to-back events, all-day events and ones of
  6 hours or more, like "No School", don't count.
- If the AI looked something up but left it out, it gets asked to check once more. If a lookup failed, the text says so.
- If the AI can't write a text, it tries 3 times. Then you get a short text that says so.
- Severe weather alerts come from the National Weather Service, for the US only. It gets your location rounded to
  about half a mile (`HOME_AI_WEATHER_LOCATION`).
- If a text doesn't arrive, the reason is in the terminal where home-ai runs.

The code is in `jobs/`, and the jobs are saved in `data/jobs.json`.

## Using Haiku

Claude Haiku is faster and better at hard questions than the local model, but it runs at Anthropic and costs money.
Without a key, there's no Haiku and everything stays on this computer.

1. Add credits and set a monthly limit at [platform.claude.com](https://platform.claude.com).
2. [Make a key](https://platform.claude.com/settings/keys), ideally one that expires, and put it in `.env` as `HOME_AI_ANTHROPIC_KEY`.
3. Restart home-ai. Admins now have a **Use Haiku** button.

**Use Haiku** starts a new chat and asks what Haiku can see: web pages, recipes and groceries, weather, to-dos,
calendars, files, sheets, and your own AI rules. Everything starts on.

- Haiku always gets your messages, your username, and today's date. It never gets your earlier chats, jobs, the
  server's status or the house temperature.
- The switches can't change during a chat. A label above the prompt shows what's on.
- Every new chat starts on the home model, and so does the next one after 30 quiet minutes. Jobs always use the home model.
- Changes, and links you didn't type, need your OK like always.
- If the money runs out, the chat says so. It never switches models by itself.
- **Think harder** has it reason more, which costs more.

The switches are in `shared/haiku-switches.ts`, and `harness/anthropic.ts` does the talking.

## Models

`npm start` uses Gemma 4 26B (about 16 GB of memory). `npm run start-low` uses gpt-oss 20B (about
12 GB). Download a model first with `ollama pull <name>`, and set `HOME_AI_MODEL` to use another.

The model answers without reasoning first, which is about twice as fast. **Think harder** in the chat
(`/think` in the terminal) turns reasoning on for one message.

**If the Mac freezes while the AI is busy**, limit Ollama's cache of earlier chats. It can grow to 8 GB on
top of the model. Run this, then quit and reopen Ollama. It lasts until the Mac restarts:

```bash
launchctl setenv LLAMA_ARG_CACHE_RAM 4096
```

[MODEL-REPORT.md](MODEL-REPORT.md) has the measurements behind these choices.

The model doesn't have to run in Ollama. Anything that speaks the OpenAI chat format works, like oMLX
or LM Studio: set `HOME_AI_MODEL_API=openai` and `HOME_AI_MODEL_URL` to where it runs. `harness/model-client.ts`
picks the client, and the rest of the code doesn't know the difference.

When a chat gets close to the context size (`HOME_AI_NUM_CTX`), the oldest tool results are dropped
from it (`harness/context-budget.ts`). If the model's program crashes or runs out of memory, home-ai
tries once more with a smaller context, then says what happened.
