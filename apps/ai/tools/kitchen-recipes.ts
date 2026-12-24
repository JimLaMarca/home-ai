import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findRecipeByName, matchRecipeNames } from "./shared/find-recipe.ts";
import {
  connectToMealie,
  getIngredientLines,
  KITCHEN_TOOL,
  KitchenError,
  replyFromKitchen,
  type Mealie,
  type Recipe,
  type RecipeSummary,
} from "./shared/mealie.ts";

const MAX_RESULTS = 25;

/**
 * search_recipes and read_recipe: look things up in the user's own recipes in Kitchen.
 *
 * @param server the MCP server to add the tools to
 * @param mealie the recipe app behind Kitchen (tests pass a pretend one)
 */
export function registerKitchenRecipes(server: McpServer, mealie: Mealie = connectToMealie()): void {
  server.registerTool(
    "search_recipes",
    {
      description:
        "Search the user's own recipes in Kitchen, their recipe app. Use it first for anything about dinners, " +
        'dishes or recipes. Give the dish or an ingredient, like "mozzarella salad" or "chicken". Leave out ' +
        "both fields to list every recipe. If several recipes fit what the user asked for, ask which one.",
      annotations: { readOnlyHint: true }, // runs without asking the user
      _meta: KITCHEN_TOOL,
      inputSchema: {
        words: z.string().optional().describe("Words from the dish's name, or an ingredient"),
        category: z.string().optional().describe('Only recipes in this category, like "Dinner" or "Side"'),
      },
    },
    async ({ words, category }) =>
      replyFromKitchen(async () => {
        const recipes = filterByCategory(await mealie.listRecipes(), category);
        if (!words?.trim()) return describeResults("Recipes in Kitchen", recipes, recipes.length);

        const nameMatches = matchRecipeNames(recipes, words);
        const nameSlugs = new Set(nameMatches.map((recipe) => recipe.slug));
        const otherMatches = filterByCategory(await mealie.searchRecipes(words), category).filter(
          (recipe) => !nameSlugs.has(recipe.slug),
        );
        if (nameMatches.length + otherMatches.length === 0) return `No recipe in Kitchen matches "${words}".`;
        return [
          nameMatches.length > 0
            ? describeResults("Matching names, best first", nameMatches, MAX_RESULTS)
            : "No recipe name matches.",
          ...(otherMatches.length > 0
            ? [describeResults("Mentioned in the recipe, such as an ingredient", otherMatches, MAX_RESULTS)]
            : []),
        ].join("\n\n");
      }),
  );

  server.registerTool(
    "read_recipe",
    {
      description:
        "Read one of the user's recipes in Kitchen: its ingredients, steps, notes and link. Use the exact name search_recipes shows.",
      annotations: { readOnlyHint: true }, // runs without asking the user
      _meta: KITCHEN_TOOL,
      inputSchema: { recipe: z.string().describe("The recipe's exact name") },
    },
    async ({ recipe }) =>
      replyFromKitchen(async () => {
        const { slug } = await findRecipeByName(mealie, recipe);
        return describeRecipe(await mealie.getRecipe(slug));
      }),
  );
}

/**
 * Keeps the recipes in one category, or all of them when no category is given.
 *
 * @throws KitchenError listing the real categories when there's no such one
 */
function filterByCategory(recipes: RecipeSummary[], category: string | undefined): RecipeSummary[] {
  const wanted = category?.trim().toLowerCase();
  if (!wanted) return recipes;
  const matching = recipes.filter((recipe) => recipe.recipeCategory.some(({ name }) => name.toLowerCase() === wanted));
  if (matching.length === 0 && recipes.length > 0) {
    const names = [...new Set(recipes.flatMap((recipe) => recipe.recipeCategory.map(({ name }) => name)))];
    if (!names.some((name) => name.toLowerCase() === wanted))
      throw new KitchenError(`No recipes in "${category}". Categories: ${names.join(", ") || "none"}.`);
  }
  return matching;
}

/**
 * Lists recipes with their names in quotes, so the model doesn't take the category as part of the name.
 */
function describeResults(heading: string, recipes: RecipeSummary[], limit: number): string {
  const lines = recipes.slice(0, limit).map((recipe) => {
    const categories = recipe.recipeCategory.map(({ name }) => name).join(", ");
    return `- "${recipe.name}"${categories ? `, category: ${categories}` : ""}`;
  });
  if (recipes.length > limit) lines.push(`…and ${recipes.length - limit} more.`);
  return [`${heading}:`, ...lines].join("\n");
}

function describeTimes({ prepTime, performTime, totalTime }: Recipe): string[] {
  const times = [
    ["Prep", prepTime],
    ["Cook", performTime],
    ["Total", totalTime],
  ].filter(([, time]) => time);
  return times.length > 0 ? [times.map(([label, time]) => `${label} time: ${time}`).join(", ")] : [];
}

function describeRecipe(recipe: Recipe): string {
  const ingredients = getIngredientLines(recipe);
  const steps = (recipe.recipeInstructions ?? []).map((step) => step.text.trim()).filter(Boolean);
  const sections = [
    recipe.name + (recipe.recipeServings ? ` (serves ${recipe.recipeServings})` : ""),
    ...describeTimes(recipe),
    ingredients.length > 0
      ? `Ingredients:\n${ingredients.map((line) => `- ${line}`).join("\n")}`
      : "No ingredients are saved for this recipe.",
    steps.length > 0
      ? `Steps:\n${steps.map((step, index) => `${index + 1}. ${step}`).join("\n")}`
      : "No steps are saved for this recipe.",
    ...(recipe.notes ?? []).map((note) => `Note, ${note.title || "untitled"}:\n${note.text}`),
    ...(recipe.orgURL ? [`Link: ${recipe.orgURL}`] : []),
  ];
  return sections.join("\n\n");
}
