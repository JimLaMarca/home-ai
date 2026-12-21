// Copies the Food Planner recipes into Mealie:
//   npm run kitchen:import              shows what it would do, and changes nothing
//   npm run kitchen:import -- --apply   does it
//
// It's safe to run again: finished recipes are skipped, and half-finished ones are completed.

import { readFileSync } from "node:fs";
import path from "node:path";
import { kitchenConfig } from "../config.ts";
import { MealieClient, type Organizer } from "./mealie-client.ts";
import { buildChanges, chooseStep, type PlannerRecipe } from "./planner.ts";

const applyChanges = process.argv.includes("--apply");
const plannerFile = path.join(import.meta.dirname, "food-planner.json");
const { recipes } = JSON.parse(readFileSync(plannerFile, "utf8")) as { recipes: PlannerRecipe[] };

if (!kitchenConfig.apiToken) {
  console.error("The import needs MEALIE_API_TOKEN in .env. apps/kitchen/README.md says how to make one.");
  process.exit(1);
}
const mealie = new MealieClient(kitchenConfig.mealieUrl, kitchenConfig.apiToken);

const organizers = new Map<string, Promise<Organizer>>();
/**
 * Looks up a category or tag, asking Mealie only once for each.
 */
function getOrganizer(kind: "categories" | "tags", name: string): Promise<Organizer> {
  const key = `${kind}:${name}`;
  if (!organizers.has(key)) organizers.set(key, mealie.getOrCreateOrganizer(kind, name));
  return organizers.get(key)!;
}

/**
 * Makes the recipe in Mealie, from its web page if it has one and the page can be read.
 *
 * @returns the new recipe's slug
 */
async function createRecipe(recipe: PlannerRecipe): Promise<string> {
  if (recipe.sourceUrl) {
    try {
      return await mealie.createRecipeFromPage(recipe.sourceUrl);
    } catch {
      console.log(`           couldn't read ${new URL(recipe.sourceUrl).hostname}, using your own ingredients`);
    }
  }
  return mealie.createRecipe(recipe.name);
}

/**
 * Creates or finishes one recipe.
 *
 * @returns what to call it in the summary
 */
async function importRecipe(recipe: PlannerRecipe, existingSlug?: string): Promise<string> {
  const category = await getOrganizer("categories", recipe.category);
  const tags = await Promise.all(recipe.tags.map((tag) => getOrganizer("tags", tag)));
  const slug = existingSlug ?? (await createRecipe(recipe));
  const { changes, usedPage } = buildChanges(recipe, await mealie.getRecipe(slug), category, tags);
  await mealie.updateRecipe(slug, changes);
  if (usedPage) return "from its web page";
  return recipe.sourceUrl ? "page unreadable, your ingredients" : "created";
}

const counts = new Map<string, number>();
function report(result: string, recipe: PlannerRecipe, detail = ""): void {
  counts.set(result, (counts.get(result) ?? 0) + 1);
  console.log(`${result.padEnd(34)} ${recipe.name}${detail}`);
}

const user = await mealie.getUser();
if (user.admin) console.log(`Note: "${user.username}" is a Mealie admin. The import only needs a normal account.`);
const existing = await mealie.listRecipes();
console.log(`${applyChanges ? "Importing" : "Dry run, nothing will change:"} ${recipes.length} recipes, as "${user.username}". Mealie has ${existing.length} now.\n`);

for (const recipe of recipes) {
  const step = chooseStep(recipe, existing, user.id);
  if (step.kind === "skip") report("already imported", recipe);
  else if (step.kind === "conflict") report("left alone", recipe, ` (you already have "${step.existingName}")`);
  else if (!applyChanges) {
    const source = recipe.sourceUrl ? ` (${new URL(recipe.sourceUrl).hostname})` : "";
    report(step.kind === "finish" ? "would finish" : recipe.sourceUrl ? "would read from its web page" : "would create", recipe, source);
  } else {
    try {
      report(await importRecipe(recipe, step.kind === "finish" ? step.slug : undefined), recipe);
    } catch (error) {
      report("FAILED", recipe, ` (${(error as Error).message})`);
      process.exitCode = 1;
    }
  }
}

console.log(`\n${[...counts].map(([result, count]) => `${result}: ${count}`).join("\n")}`);
if (!applyChanges) console.log("\nTo do it: npm run kitchen:import -- --apply");
