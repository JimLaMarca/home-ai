import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeCalendarDate, parseCalendarDate, toCalendarDate } from "../shared/calendar-date.ts";
import { findRecipeByName } from "./shared/find-recipe.ts";
import {
  connectToMealie,
  getShoppingLines,
  KITCHEN_TOOL,
  KitchenError,
  replyFromKitchen,
  type Mealie,
  type PlannedMeal,
} from "./shared/mealie.ts";

/**
 * How far ahead a meal can be planned. Further than this is most likely a wrong year.
 */
const MAX_DAYS_AHEAD = 180;

const dateSchema = z.string().describe("Like 2026-12-25. Check today's date with get_time first");

/**
 * read_meal_plan and add_to_meal_plan: the calendar of planned meals in Kitchen. Meals can be added
 * but not removed.
 *
 * @param server the MCP server to add the tools to
 * @param mealie the recipe app behind Kitchen (tests pass a pretend one)
 * @param getNow the current time (tests pass a fixed one)
 */
export function registerKitchenMealPlan(
  server: McpServer,
  mealie: Mealie = connectToMealie(),
  getNow: () => Date = () => new Date(),
): void {
  server.registerTool(
    "read_meal_plan",
    {
      description:
        'See which meals are planned in Kitchen, such as "what\'s for dinner this week?". Set includeIngredients to ' +
        "also get what to buy for each meal, for adding a week's food to the grocery list.",
      annotations: { readOnlyHint: true }, // runs without asking the user
      _meta: KITCHEN_TOOL,
      inputSchema: {
        from: dateSchema,
        to: dateSchema,
        includeIngredients: z.boolean().optional().describe("Also list what to buy for each meal"),
      },
    },
    async ({ from, to, includeIngredients }) =>
      replyFromKitchen(async () => {
        needDate(from);
        needDate(to);
        if (from > to) throw new KitchenError("The first day has to come before the last one.");
        const meals = await mealie.listMeals(from, to);
        const range =
          from === to ? describeCalendarDate(from) : `${describeCalendarDate(from)} to ${describeCalendarDate(to)}`;
        if (meals.length === 0) return `Nothing is planned for ${range}.`;
        const ingredients = includeIngredients ? await readIngredients(mealie, meals) : null;
        return meals
          .map((meal) => {
            const line = `- ${describeCalendarDate(meal.date)}, ${meal.entryType}: ${getMealName(meal)}`;
            return ingredients ? `${line}\n  To buy: ${describeIngredients(meal, ingredients)}` : line;
          })
          .join("\n");
      }),
  );

  server.registerTool(
    "add_to_meal_plan",
    {
      title: "Add this to your meal plan in Kitchen?",
      description:
        "Put one of the user's recipes on a day in Kitchen's meal plan. When the user says what they want to eat on " +
        'a day, that\'s a request to add it. Never ask "shall I add it?" in your reply: call this, and the app ' +
        "itself shows the user the recipe and the day to approve before anything changes. " +
        "Find the recipe with search_recipes and work out the day with get_time first.",
      _meta: KITCHEN_TOOL,
      inputSchema: {
        recipe: z.string().describe("The recipe's exact name, as search_recipes shows it"),
        date: dateSchema,
        meal: z.enum(["breakfast", "lunch", "dinner", "side"]),
      },
    },
    async ({ recipe: name, date, meal }) =>
      replyFromKitchen(async () => {
        needUpcomingDate(date, getNow());
        const recipe = await findRecipeByName(mealie, name);
        const sameMeal = (await mealie.listMeals(date, date)).filter((planned) => planned.entryType === meal);
        const when = `${meal} on ${describeCalendarDate(date)}`;
        if (sameMeal.some((planned) => planned.recipe?.id === recipe.id))
          return `${recipe.name} is already planned for ${when}. Nothing changed.`;
        await mealie.addMeal(date, meal, recipe.id);
        const alsoPlanned =
          sameMeal.length > 0 ? ` Also planned for that meal: ${sameMeal.map(getMealName).join(", ")}.` : "";
        return `Added ${recipe.name} for ${when}.${alsoPlanned}\n${await describeShoppingList(mealie, recipe.slug)}`;
      }),
  );
}

/**
 * What to buy for a meal that was just added, so the model can offer it right away. The meal is
 * already saved by then, so a problem reading the recipe doesn't count as a failure.
 */
async function describeShoppingList(mealie: Mealie, slug: string): Promise<string> {
  try {
    const lines = getShoppingLines(await mealie.getRecipe(slug));
    return lines.length > 0 ? `To buy for it: ${lines.join("; ")}` : "No ingredients are saved for it.";
  } catch {
    return "Its ingredients couldn't be read.";
  }
}

/**
 * Reads what to buy for each planned recipe. A recipe planned twice is only read once.
 *
 * @returns the lines to buy, by recipe slug
 */
async function readIngredients(mealie: Mealie, meals: PlannedMeal[]): Promise<Map<string, string[]>> {
  const slugs = [...new Set(meals.flatMap((meal) => (meal.recipe ? [meal.recipe.slug] : [])))];
  const ingredients = new Map<string, string[]>();
  for (const slug of slugs) ingredients.set(slug, getShoppingLines(await mealie.getRecipe(slug)));
  return ingredients;
}

function describeIngredients(meal: PlannedMeal, ingredients: Map<string, string[]>): string {
  if (!meal.recipe) return "unknown, this isn't a saved recipe";
  return ingredients.get(meal.recipe.slug)?.join("; ") || "no ingredients are saved for this recipe";
}

/**
 * A meal is usually a recipe, but people can also type a plain note like "Leftovers".
 */
function getMealName(meal: PlannedMeal): string {
  return meal.recipe?.name || meal.title || meal.text || "untitled";
}

function needDate(date: string): Date {
  const parsed = parseCalendarDate(date);
  if (!parsed) throw new KitchenError(`"${date}" isn't a date. Write it like 2026-12-25.`);
  return parsed;
}

function needUpcomingDate(date: string, now: Date): void {
  const parsed = needDate(date);
  const today = toCalendarDate(now);
  if (date < today)
    throw new KitchenError(`${describeCalendarDate(date)} has passed. Today is ${describeCalendarDate(today)}.`);
  const daysAhead = (parsed.getTime() - now.getTime()) / (24 * 60 * 60 * 1000);
  if (daysAhead > MAX_DAYS_AHEAD)
    throw new KitchenError(`${describeCalendarDate(date)} is too far ahead. Today is ${describeCalendarDate(today)}.`);
}
