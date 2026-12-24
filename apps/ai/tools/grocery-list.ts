import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AppleReminders, parseAllowedLists, RemindersError } from "./shared/apple-reminders.ts";

/**
 * The Apple Reminders list these tools use. The model can't pick a different list.
 */
const LIST_NAME = process.env.HOME_AI_GROCERY_LIST ?? "Groceries";

/**
 * Most items one call can add or check off, so a confused model can't flood the list.
 */
const MAX_ITEMS_PER_CALL = 40;

const MAX_ITEM_LENGTH = 120;

/**
 * The real Reminders, limited to the lists in HOME_AI_REMINDERS_LISTS. The grocery list still
 * has to be on that allowlist; naming it in HOME_AI_GROCERY_LIST isn't enough on its own.
 */
function connectToReminders(): AppleReminders {
  return new AppleReminders(parseAllowedLists(process.env.HOME_AI_REMINDERS_LISTS));
}

class GroceryError extends Error {}

/**
 * One item as the model may send it: plain text, or an object like {"name": "garlic"}, which
 * some models produce. Both become plain text before anything else sees them.
 */
const itemSchema = z
  .union([z.string(), z.object({ name: z.string() })])
  .transform((item) => (typeof item === "string" ? item : item.name));

/**
 * The grocery tools: read the list, add items, and check items off. They only ever touch the
 * one list from HOME_AI_GROCERY_LIST, and there's no way to delete anything.
 *
 * @param server the MCP server to add the tools to
 * @param reminders Apple Reminders, limited to allowed lists (tests pass one with a fake reminders-cli)
 */
export function registerGroceryList(server: McpServer, reminders: AppleReminders = connectToReminders()): void {
  server.registerTool(
    "read_grocery_list",
    {
      description: `Read the user's grocery list (the "${LIST_NAME}" list in Apple Reminders). Shows what still needs buying.`,
      annotations: { readOnlyHint: true }, // runs without asking the user
      inputSchema: {
        includeDone: z.boolean().optional().describe("Also show items already checked off"),
      },
    },
    async ({ includeDone }) =>
      respond(async () => {
        const items = await reminders.readList(LIST_NAME, includeDone ?? false);
        if (items.length === 0) return `The ${LIST_NAME} list is empty.`;
        return [`${LIST_NAME}:`, ...items.map((item) => `- ${item.title}${item.isCompleted ? " (done)" : ""}`)].join(
          "\n",
        );
      }),
  );

  server.registerTool(
    "add_grocery_items",
    {
      title: `Add these to your ${LIST_NAME} list?`,
      description:
        `Add items to the user's grocery list (the "${LIST_NAME}" list in Apple Reminders). ` +
        "The user is shown exactly what you're adding and approves it before anything changes, so call this " +
        'directly instead of asking "shall I add these?" first. ' +
        "Items already on the list are skipped automatically. Only add things you actually found or the " +
        "user asked for: if a recipe is somewhere you can't read (like a book), tell the user instead of guessing. " +
        'Write items the way a person writes a shopping list, not recipe lines: "garlic", not "3 tbsp minced ' +
        'garlic". Combine repeats, keep amounts only when they matter for buying ("2 lb chicken thighs", ' +
        '"14 oz can crushed tomatoes"), and leave out prep words like chopped or minced.',
      inputSchema: {
        items: z.array(itemSchema).min(1).max(MAX_ITEMS_PER_CALL).describe("One entry per item, as plain text"),
      },
    },
    async ({ items }) =>
      respond(async () => {
        const wanted = cleanItems(items);
        const onList = new Set((await reminders.readList(LIST_NAME, false)).map((item) => normalize(item.title)));
        const added: string[] = [];
        const skipped: string[] = [];
        for (const item of wanted) {
          if (onList.has(normalize(item))) {
            skipped.push(item);
            continue;
          }
          await reminders.addReminder(LIST_NAME, item);
          onList.add(normalize(item));
          added.push(item);
        }
        return summarize([
          ["Added", added],
          ["Already on the list, so skipped", skipped],
        ]);
      }),
  );

  server.registerTool(
    "check_off_grocery_items",
    {
      title: `Check these off your ${LIST_NAME} list?`,
      description: `Mark items on the user's grocery list (the "${LIST_NAME}" list in Apple Reminders) as done. Use the item names as read_grocery_list shows them. The user approves each change before it happens.`,
      inputSchema: {
        items: z.array(itemSchema).min(1).max(MAX_ITEMS_PER_CALL).describe("The items to check off, as plain text"),
      },
    },
    async ({ items }) =>
      respond(async () => {
        const remaining = await reminders.readList(LIST_NAME, false);
        const checkedOff: string[] = [];
        const notFound: string[] = [];
        for (const item of cleanItems(items)) {
          const match = remaining.find((reminder) => normalize(reminder.title) === normalize(item));
          if (!match) {
            notFound.push(item);
            continue;
          }
          await reminders.completeReminder(LIST_NAME, match.externalId);
          remaining.splice(remaining.indexOf(match), 1);
          checkedOff.push(match.title);
        }
        return summarize([
          ["Checked off", checkedOff],
          ["Not on the list", notFound],
        ]);
      }),
  );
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

/**
 * Runs a tool's work and turns the result, or the failure, into an MCP reply.
 */
async function respond(work: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await work() }] };
  } catch (error) {
    const message =
      error instanceof GroceryError || error instanceof RemindersError
        ? error.message
        : `Something went wrong: ${(error as Error).message}`;
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}
