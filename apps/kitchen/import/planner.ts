// Works out what to do with each Food Planner recipe. Nothing here talks to Mealie.

import type { Organizer, Recipe, RecipeChanges, RecipeSummary } from "./mealie-client.ts";

export const DONE_TAG = "food-planner";
const SHOPPING_LIST_TITLE = "Shopping list (Food Planner)";

export type PlannerRecipe = {
  name: string;
  category: string;
  tags: string[];
  ingredients: string[];
  sourceUrl?: string;
  notes?: { title: string; text: string }[];
  instructions?: string[];
};

/**
 * skip: imported before. conflict: someone else's recipe has this name or link, so leave it alone.
 * finish: an earlier import stopped partway. create: it's new.
 */
export type Step =
  | { kind: "skip" }
  | { kind: "conflict"; existingName: string }
  | { kind: "finish"; slug: string }
  | { kind: "create" };

/**
 * Decides what to do with one recipe. Our tag goes on in the same step as everything else, so a
 * recipe with the tag is complete, and one of ours without it isn't.
 *
 * @param existing every recipe in Mealie now
 * @param importUserId the account the import runs as; its recipes are ours to finish
 */
export function chooseStep(recipe: PlannerRecipe, existing: RecipeSummary[], importUserId: string): Step {
  const isMatch = (candidate: RecipeSummary) =>
    candidate.name.trim().toLowerCase() === recipe.name.trim().toLowerCase() ||
    // A page's own title can differ from our name for it, until the import renames it.
    (recipe.sourceUrl !== undefined && candidate.orgURL === recipe.sourceUrl);
  const matches = existing.filter(isMatch);

  if (matches.some((match) => match.tags.some((tag) => tag.slug === DONE_TAG))) return { kind: "skip" };
  const others = matches.find((match) => match.userId !== importUserId);
  if (others) return { kind: "conflict", existingName: others.name };
  return matches[0] ? { kind: "finish", slug: matches[0].slug } : { kind: "create" };
}

/**
 * Checks that Mealie really found a recipe on the page. When it can't, it saves placeholder lines
 * like "Could not detect ingredients" instead of failing.
 */
function hasPageRecipe({ orgURL, recipeIngredient, recipeInstructions }: Recipe): boolean {
  const ingredients = recipeIngredient.map((ingredient) => ingredient.display ?? ingredient.note ?? "");
  const steps = recipeInstructions.map((instruction) => instruction.text);
  const isReal = (lines: string[]) => lines.length > 0 && !lines.some((line) => line.startsWith("Could not detect"));
  return orgURL !== null && isReal(ingredients) && isReal(steps);
}

/**
 * Builds everything to save on a recipe. A recipe read from a web page keeps the page's
 * ingredients and steps, with our own list as a note. Otherwise our lines are the ingredients, just
 * as they're written.
 *
 * @param saved the recipe as Mealie has it now
 * @returns the changes, and whether the page's own recipe was used
 */
export function buildChanges(
  recipe: PlannerRecipe,
  saved: Recipe,
  category: Organizer,
  tags: Organizer[],
): { changes: RecipeChanges; usedPage: boolean } {
  const usedPage = hasPageRecipe(saved);
  const base = {
    name: recipe.name,
    recipeCategory: [category],
    tags,
    ...(recipe.sourceUrl ? { orgURL: recipe.sourceUrl } : {}),
  };
  const ownNotes = recipe.notes ?? [];
  if (usedPage) {
    const shoppingList = { title: SHOPPING_LIST_TITLE, text: recipe.ingredients.map((line) => `- ${line}`).join("\n") };
    const pageNotes = saved.notes.filter((note) => note.title !== SHOPPING_LIST_TITLE);
    return { usedPage, changes: { ...base, notes: [...pageNotes, ...ownNotes, shoppingList] } };
  }
  return {
    usedPage,
    changes: {
      ...base,
      recipeIngredient: recipe.ingredients.map((line) => ({ note: line, quantity: 0 })),
      recipeInstructions: (recipe.instructions ?? []).map((text) => ({ text })),
      notes: ownNotes,
    },
  };
}
