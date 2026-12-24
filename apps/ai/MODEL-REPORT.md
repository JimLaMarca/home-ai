# Which model setup home-ai should use

Measured on December 21, 2026, on an M1 Pro with 32 GB of memory, with Chrome, VS Code and Kitchen
open like on a normal day.

## The answer

**Keep Gemma 4 26B in Ollama, and change a few settings.** No other model or program did better.

| Setting                          | Before                                          | Now                                                                   | Where it lives              |
| -------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------- | --------------------------- |
| Reasoning before every answer    | On                                              | Off, with a **Think harder** button for one message                   | home-ai                     |
| What's read from a web page      | Everything, link addresses and reviews included | Ingredients and other key facts first, no reviews, few link addresses | home-ai                     |
| Most text from one page or sheet | 24,000 / 16,000 characters                      | 24,000 for both                                                       | home-ai                     |
| Ollama's cache of earlier chats  | Up to 8 GB                                      | Up to 4 GB                                                            | Ollama, **not applied yet** |

|                                       | Before         | Now     |
| ------------------------------------- | -------------- | ------- |
| Typical question                      | 19 s           | 7 s     |
| All 15 everyday questions             | 6.7 to 7.0 min | 2.7 min |
| Slowest question                      | 1.7 to 1.9 min | 0.9 min |
| Seconds macOS warned about low memory | 87 to 167      | 0       |
| Swap growth                           | 0.7 to 1.0 GB  | 0       |

## What most likely caused the freezes

Ollama keeps a copy of earlier chats in memory so it can pick them up again quickly. That copy may
grow to 8 GB, on top of the 16 GB the model needs. In seven minutes of normal questions it reached
6.6 GB, macOS started warning about memory, and the computer began swapping to a disk that is 98%
full.

With a limit on that cache, every run had no warnings and no swapping.

A full freeze never happened during the tests, so this is the best explanation, not a proven one.
These were ruled out:

- **Long chats.** The model's memory for a chat is set aside when it loads, and is only about 1 GB.
- **Several requests at once.** Ollama already handles one at a time.
- **Two models loaded together.** That never happened in Ollama's log.

## Everyday questions

15 questions like the ones in home-ai's logs: quick facts, groceries, recipes, a sheet, web pages and
a meal plan. "Passed" counts automatic checks: the right tools, no invented changes, the right facts.

| Setup                                        | Typical | Total        | Passed | Peak locked memory | Low-memory warnings |
| -------------------------------------------- | ------- | ------------ | ------ | ------------------ | ------------------- |
| Gemma 26B, as it was (two runs)              | 19 s    | 6.7, 7.0 min | 14, 15 | 19.2, 19.6 GB      | 167, 87 s           |
| + 2 GB cache                                 | 18 s    | 6.6 min      | 14     | 18.9 GB            | 0                   |
| + 2 GB cache, compressed context (q8)        | 26 s    | 8.3 min      | 15     | 19.7 GB            | 0                   |
| + 2 GB cache, 24k context, short pages       | 20 s    | 5.5 min      | 15     | 20.0 GB            | 0                   |
| + 2 GB cache, no reasoning (two runs)        | 7, 8 s  | 3.3 min      | 15, 14 | 19.5, 19.6 GB      | 0                   |
| + 2 GB cache, no reasoning, short pages      | 7 s     | 2.2 min      | 14     | 19.5 GB            | 0                   |
| + 4 GB cache, no reasoning, short pages      | 7 s     | 2.2 min      | 14     | 19.0 GB            | 0                   |
| **+ 4 GB cache, no reasoning, tidied pages** | **7 s** | **2.7 min**  | **14** | **18.9 GB**        | **0**               |
| Short pages, on oMLX                         | 7 s     | 2.3 min      | 15     | 18.9 GB            | 0                   |
| gpt-oss 20B                                  | 9 s     | 3.4 min      | 11     | 15.7 GB            | 0                   |
| Gemma 12B                                    | 27 s    | 11.3 min     | 14     | 11.2 GB            | 0                   |
| Gemma 12B, no reasoning                      | 16 s    | 7.5 min      | 15     | 13.4 GB            | 0                   |
| Qwen 3.5 9B                                  | 19 s    | 6.1 min      | 13     | 15.2 GB            | 0                   |
| Qwen 3.5 9B, no reasoning                    | 10 s    | 3.6 min      | 12     | 16.7 GB            | 0                   |

"Short pages" were cut at 12,000 characters, "tidied pages" at 24,000.

A difference of one passed question is noise: the same setup scored 14 and 15 on different runs.

All setups below the first row had a 2 GB cache limit unless the row says otherwise. Qwen ran in
Ollama's own MLX engine, where that limit doesn't apply.

## How much of a page to read

Cutting pages at 12,000 characters was the fastest, and passed the same checks. But it lost the whole
ingredient list of a cinnamon roll recipe, which none of the questions asked about. So the limit is
24,000 again, and the space is used better:

| Page                                 | Before            | Now                             |
| ------------------------------------ | ----------------- | ------------------------------- |
| Cinnamon roll recipe (King Arthur)   | 20,100 characters | 18,800                          |
| Butter chicken recipe (Cafe Delites) | Cut at the limit  | Only nutrition and comments cut |
| Butter chicken (Wikipedia)           | 16,600            | 7,400                           |
| Cinnamon roll (Wikipedia)            | 21,100            | 12,300                          |
| Alfredo sauce (Wikipedia)            | Cut at the limit  | 23,100, whole                   |

A new question about the cinnamon roll ingredients now gets the right amounts.

## Harder questions, with and without reasoning

Five questions that need some thought, asked with short pages (none of them reads a page): scaling a recipe, working back from 6 PM, planning three
dinners around rules, comparing two recipes, and making a recipe dairy free.

|              | No reasoning | Reasoning |
| ------------ | ------------ | --------- |
| Typical time | 14 s         | 35 s      |
| Passed       | 4 of 5       | 4 of 5    |

Read side by side, the answers were about equally good. Each made small slips: without reasoning, 6.25
tablespoons became "6 tablespoons + 1/2 teaspoon" (with the right number next to it), and with
reasoning, one of the suggested dinner plans had two pasta nights instead of one. Five questions are
too few to say reasoning never helps, which is why the button is there.

## Stress test

One long chat with four web pages and two questions about earlier ones, then two people chatting at
the same time.

|                              | Before      | Short pages | Now (tidied pages) | Short pages, oMLX |
| ---------------------------- | ----------- | ----------- | ------------------ | ----------------- |
| Total                        | 16.3 min    | 6.4 min     | 10.6 min           | 4.3 min           |
| Long chat, per page          | 43 to 109 s | 17 to 26 s  | 19 to 41 s         | 15 to 18 s        |
| Two people, slowest question | 3.0 min     | 1.7 min     | 3.1 min            | 1.1 min           |
| Low-memory warnings          | 171 s       | 0           | 0                  | 0                 |
| Least memory free            | 16%         | 26%         | 36%                | 19%               |

**Two people at once is still slow.** Reading more of each page means the slowest question takes as
long as it did before. If that gets annoying, `HOME_AI_MAX_RESULT_CHARS=12000` is the quick fix.

An earlier, longer version ran with a 2 GB cache and long pages. Two people at once then waited up to
12 minutes, because the cache only had room for one of the two chats. That's why the limit is 4 GB and
not 2.

## Why not the others

- **oMLX** runs the same model with the same quality. It was no faster on normal questions, and
  faster with two people at once. It also left less memory free, wrote 3.8 GB of cache to the disk,
  and refuses questions when memory is tight. On its safest setting it refused all of them. Not worth
  a second program now, but it's the one to try if two people often chat at once.
- **gpt-oss 20B** missed 4 of 15. The worst: it said it had added groceries when it hadn't.
- **Gemma 12B** did well on everyday questions, but in a long chat it stopped opening web pages and
  made up what they said.
- **Qwen 3.5 9B** skipped the grocery rules and one of the web pages.
- **Compressed context (q8)** was a third slower and saved about half a gigabyte.
- **Bigger Qwen models** weren't tested: 23 GB and 37 GB don't fit next to everything else, and there
  wasn't enough disk space.

**A smaller, safer backup:** none of them earned it. `npm run start-low` (gpt-oss) still works for when
memory is really tight, but check what it says it did.

**Two models, a small one for easy questions:** not worth it. The small ones weren't faster than Gemma
without reasoning, and both together don't fit in memory.

## What still goes wrong

- **Swapping an ingredient doesn't always reach the steps.** Asked for oat milk, it changes the
  ingredient list and often leaves "milk" in the steps, with or without reasoning. The approval card
  shows what will change, so check it there.
- **It can get the date wrong.** Twice, without reasoning, it tried to plan a meal in 2025 without
  checking today's date. The last time it was told the date had passed, and corrected itself. Telling
  it the date in every chat would likely fix this.

## Applying it

The home-ai settings are the defaults on this branch. This line in `.env` turns reasoning back on:

```bash
HOME_AI_MODEL_THINK=on
```

The cache limit belongs to Ollama, so it has to be set there. Run this, then quit and reopen Ollama:

```bash
launchctl setenv LLAMA_ARG_CACHE_RAM 4096
```

It lasts until the Mac restarts, then has to be set again. To undo it sooner:

```bash
launchctl unsetenv LLAMA_ARG_CACHE_RAM
```

**This is the setting that matters for the freezes.** Without it, home-ai is faster but the cache can
still grow to 8 GB.

## How it was measured

Every question went through home-ai's real agent loop, with the real tools and system prompt, at
temperature 0. Pages, recipes and sheets were read once and replayed, so every setup saw the same
text. Tools that change something only pretended to. Memory was read every second by a separate
process. "Locked memory" is what macOS can't swap out, for the whole computer.
The benchmark code was removed afterwards. It's still in the git history, under `bench/`.
