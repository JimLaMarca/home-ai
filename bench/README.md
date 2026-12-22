# Benchmark

Asks a model setup your own kind of questions, through home-ai's real agent loop, and measures how
long it takes, whether it used the right tools, and what it does to the computer's memory.

The results of the last round are in [REPORT.md](REPORT.md).

## Running it

1. Stop home-ai, so two models don't have to fit in memory at once.
2. Write your questions in `bench/private/questions.json`. `questions.example.json` shows how, and
   `checks.ts` explains every field.
3. Pick setups from `configs.ts`, or add your own there:

```bash
npm run bench -- baseline gemma-pick
```

| Option | What it does |
|---|---|
| `--only=page` | Only the questions whose ID contains "page". Prints the result but doesn't save it. |
| `--hard` | The questions under `hard` instead of the usual ones |
| `--soak` | A stress test: one long chat full of web pages, then two people chatting at once |

## What it does and doesn't touch

- **Nothing gets changed.** Tools that would change something (groceries, recipes, the meal plan) are
  stand-ins that only pretend. Tools that read run for real once, and are replayed from
  `bench/private/` after that, so every setup sees the same text.
- **Your Ollama is left alone.** The benchmark starts its own on port 11435 and stops it again.
- **It stops itself** when memory or disk space gets dangerously low (`sampler.ts`).
- **Your questions and results stay here.** `bench/private/` and `bench/results/` are never committed.

oMLX isn't installed. To test it again, put `omlx` on your path and the model in
`bench/private/omlx/models/`.

If you kill the benchmark halfway, check that no `llama-server` is left behind: it holds on to about
16 GB.
