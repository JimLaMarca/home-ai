# AI

A chat assistant that runs on this computer, using a local model through Ollama. It's written from
scratch, without an agent framework.

- `harness/` runs the conversation: it sends messages to the model, runs the tools it asks for, and
  writes a log.
- `tools/` has one file per tool, served over MCP by `tools-server.ts`. To add one, see
  `tools/index.ts`.
- `api/` and `web/` are the web version. `cli.ts` is the terminal one (`npm run chat`).
- `rules.md` holds your own instructions for the model, such as "check my sheet first".

## Good to know

- **Changes need your OK.** A tool that changes something, like adding groceries, shows a card and
  waits for you to approve it.
- **Tools only reach what you list.** The sheets, Reminders lists and folder it can use are set in
  `.env`.
- **Logs** are in `logs/`, and are deleted after 30 days. You see your own, and admins see everyone's.
- **Recipes** still come from the Google Sheet. The AI can't see Kitchen yet.

## Models

`npm start` uses Gemma 4 26B (about 16 GB of memory). `npm run start-low` uses gpt-oss 20B (about
12 GB). Download a model first with `ollama pull <name>`, and set `HOME_AI_MODEL` to use another.
