# AI

A chat assistant that runs on this computer, using a local model through Ollama. It's written from
scratch, without an agent framework.

- `harness/` runs the conversation: it sends messages to the model, runs the tools it asks for, and
  writes a log.
- `tools/` has one file per tool, served over MCP by `tools-server.ts`. To add one, see
  `tools/index.ts`.
- `api/` and `web/` are the web version. `cli.ts` is the terminal one (`npm run chat`).
- `rules.md` holds your own instructions for the model, such as "look in Kitchen first".

## Good to know

- **Changes need your OK.** A tool that changes something, like adding groceries, shows a card and
  waits for you to approve it. You can also type what to change, like "I already have garlic, add the
  rest", and it comes back with a new version.
- **Tools only reach what you list.** The sheets, Reminders lists and folder it can use are set in
  `.env`.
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
  open Family Hub get those tools. The AI can read the list and add to it, but can't check off or delete
  anything.

## Using Kitchen

Connect it once, as described in the [Kitchen README](../kitchen/README.md#letting-the-ai-use-kitchen).
Then you can say things like:

- "I want tomato and mozzarella salad for dinner Friday"
- "What's for dinner this week?"
- "Add this week's food to my grocery list"
- "Add this recipe to my dinners: <link>"
- "Swap the heavy cream for yogurt in Butter Chicken"

A tool that changes something needs a `title`, which is the question on its card. To show exactly what
would change, add a preview tool too, like in `tools/edit-recipe.ts`.

A new tool that uses Kitchen needs `_meta: KITCHEN_TOOL` (`tools/shared/mealie.ts`), or everyone who can
open the AI gets it.

## Using Family Hub

It needs no setup. Say things like:

- "Add wash the car to my to-dos"
- "Add pay the electric bill to Dani's to-dos"
- "What's on the to-do list?"

A new tool that uses Family Hub needs `_meta: FAMILY_HUB_TOOL` (`tools/shared/family-hub.ts`).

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
