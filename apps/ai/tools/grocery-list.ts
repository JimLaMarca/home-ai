import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { ToolError } from "../shared/tool-error.ts";
import type { AppleReminders, Reminder } from "./shared/apple-reminders.ts";

/**
 * Most items one call can add or check off, so a confused model can't flood the list.
 */
const MAX_ITEMS_PER_CALL = 40;

const MAX_ITEM_LENGTH = 120;

/**
 * Reminders takes a moment for each item, so a long list needs more than the usual limit. It stops by itself
 * before that, to be able to say how far it got.
 */
const TIMEOUT_MS = 90_000;
const STOP_AFTER_MS = 60_000;

class GroceryError extends ToolError {}

/**
 * One item as the model may send it: plain text, or an object like {"name": "garlic"}, which
 * some models produce. Both become plain text before anything else sees them.
 */
const itemSchema = z
  .union([z.string(), z.object({ name: z.string() })])
  .transform((item) => (typeof item === "string" ? item : item.name));

/**
 * The grocery tools: read the list, add items, and check items off. They only ever touch this one list, and
 * there's no way to delete anything.
 *
 * @param listName the Apple Reminders list to use. The model can't pick a different one.
 * @param reminders Apple Reminders, limited to allowed lists (tests pass one with a fake reminders-cli)
 * @param stopAfterMs how long to keep going before it stops between two items
 */
export function createGroceryTools(
  listName: string,
  reminders: AppleReminders,
  stopAfterMs = STOP_AFTER_MS,
): ToolDefinition[] {
  const groceryTool = { access: "everyone" as const, haiku: "food" as const, failure: "Something went wrong" };
  return [
    defineTool({
      ...groceryTool,
      name: "read_grocery_list",
      description: `Read the user's grocery list (the "${listName}" list in Apple Reminders). Shows what still needs buying.`,
      changesThings: false,
      jobLabel: "grocery list",
      input: { includeDone: z.boolean().default(false).describe("Also show items already checked off") },
      async run({ includeDone }) {
        const items = await reminders.readList(listName, includeDone);
        if (items.length === 0) return `The ${listName} list is empty.`;
        return [`${listName}:`, ...items.map((item) => `- ${item.title}${item.isCompleted ? " (done)" : ""}`)].join(
          "\n",
        );
      },
    }),
    defineTool({
      ...groceryTool,
      name: "add_grocery_items",
      title: `Add these to your ${listName} list?`,
      description:
        `Add items to the user's grocery list (the "${listName}" list in Apple Reminders). ` +
        "The user is shown exactly what you're adding and approves it before anything changes, so call this " +
        'directly instead of asking "shall I add these?" first. ' +
        "Items already on the list are skipped automatically. Only add things you actually found or the " +
        "user asked for: if a recipe is somewhere you can't read (like a book), tell the user instead of guessing. " +
        'Write items the way a person writes a shopping list, not recipe lines: "garlic", not "3 tbsp minced ' +
        'garlic". Combine repeats, keep amounts only when they matter for buying ("2 lb chicken thighs", ' +
        '"14 oz can crushed tomatoes"), and leave out prep words like chopped or minced.',
      changesThings: true,
      timeoutMs: TIMEOUT_MS,
      input: {
        items: z.array(itemSchema).min(1).max(MAX_ITEMS_PER_CALL).describe("One entry per item, as plain text"),
      },
      async run({ items }, signal) {
        const wanted = cleanItems(items);
        const onList = new Set((await reminders.readList(listName, false)).map((item) => normalize(item.title)));
        const isNew = (item: string) => !onList.has(normalize(item));
        const { done, problem, left } = await handleEach(wanted.filter(isNew), signal, stopAfterMs, (item) =>
          reminders.addReminder(listName, item),
        );
        return summarize([
          ["Added", done],
          ["Already on the list, so skipped", wanted.filter((item) => !isNew(item))],
          [`Not added, because ${problem}`, left],
        ]);
      },
    }),
    defineTool({
      ...groceryTool,
      name: "check_off_grocery_items",
      title: `Check these off your ${listName} list?`,
      description: `Mark items on the user's grocery list (the "${listName}" list in Apple Reminders) as done. Use the item names as read_grocery_list shows them. The user approves each change before it happens.`,
      changesThings: true,
      timeoutMs: TIMEOUT_MS,
      input: {
        items: z.array(itemSchema).min(1).max(MAX_ITEMS_PER_CALL).describe("The items to check off, as plain text"),
      },
      async run({ items }, signal) {
        const wanted = cleanItems(items);
        const listItems = new Map(
          (await reminders.readList(listName, false)).map((item) => [normalize(item.title), item]),
        );
        const found = wanted.flatMap((item) => listItems.get(normalize(item)) ?? []);
        const { done, problem, left } = await handleEach(found, signal, stopAfterMs, (item) =>
          reminders.completeReminder(listName, item.externalId),
        );
        const getTitles = (items: Reminder[]) => items.map((item) => item.title);
        return summarize([
          ["Checked off", getTitles(done)],
          ["Not on the list", wanted.filter((item) => !listItems.has(normalize(item)))],
          [`Not checked off, because ${problem}`, getTitles(left)],
        ]);
      },
    }),
  ];
}

/**
 * Handles items one at a time, and stops when it's out of time or one fails. That way the model always hears
 * what was done, and never thinks nothing was.
 *
 * @throws if the very first item fails, since nothing was done then
 */
async function handleEach<Item>(
  items: Item[],
  signal: AbortSignal,
  stopAfterMs: number,
  handle: (item: Item) => Promise<void>,
): Promise<{ done: Item[]; problem: string; left: Item[] }> {
  const stopAt = performance.now() + stopAfterMs;
  for (const [index, item] of items.entries()) {
    const stopWith = (problem: string) => ({ done: items.slice(0, index), problem, left: items.slice(index) });
    if (signal.aborted) return stopWith("it was stopped");
    if (performance.now() >= stopAt) return stopWith("Reminders is taking too long");
    try {
      await handle(item);
    } catch (error) {
      if (index === 0) throw error;
      return stopWith((error as Error).message);
    }
  }
  return { done: items, problem: "", left: [] };
}

/**
 * Tidies the model's items: trims them, drops list bullets like "- " and blank or repeated
 * entries, and refuses anything that doesn't look like one shopping list item.
 *
 * @throws GroceryError for an item that's too long or spans several lines
 */
export function cleanItems(items: string[]): string[] {
  const cleaned: string[] = [];
  for (const raw of items) {
    const item = raw.replace(/^[\s\-*•]+/, "").trim();
    if (!item) continue;
    if (item.length > MAX_ITEM_LENGTH || /[\r\n]/.test(item)) {
      throw new GroceryError(
        `"${item.slice(0, 40)}…" doesn't look like one grocery item. Send one short item per entry.`,
      );
    }
    if (!cleaned.some((existing) => normalize(existing) === normalize(item))) cleaned.push(item);
  }
  if (cleaned.length === 0) throw new GroceryError("No items to work with.");
  return cleaned;
}

/**
 * Compares items loosely: "Kale " and "kale" count as the same.
 */
function normalize(item: string): string {
  return item.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Builds the tool's reply from labeled groups, leaving out empty groups.
 */
function summarize(groups: [label: string, items: string[]][]): string {
  const lines = groups.filter(([, items]) => items.length > 0).map(([label, items]) => `${label}: ${items.join(", ")}`);
  return lines.join("\n") || "Nothing changed.";
}
