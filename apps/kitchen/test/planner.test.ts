import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipe } from "../import/mealie-client.ts";
import { buildChanges, chooseStep, DONE_TAG, type PlannerRecipe } from "../import/planner.ts";

const ME = "import-user";
const category = { id: "c1", name: "Dinner", slug: "dinner" };
const doneTag = { id: "t1", name: "food-planner", slug: DONE_TAG };
const recipe: PlannerRecipe = {
  name: "Butter Chicken",
  category: "Dinner",
  tags: ["food-planner"],
  ingredients: ["Chicken Thighs (3lbs)", "rice"],
  sourceUrl: "https://example.com/butter-chicken",
  notes: [{ title: "Cookbook", text: "p7" }],
};

function makeSaved(changes: Partial<Recipe> = {}): Recipe {
  return { slug: "butter-chicken", name: "Butter Chicken", userId: ME, orgURL: null, tags: [], recipeIngredient: [], recipeInstructions: [], notes: [], ...changes };
}

test("new recipes are created, finished ones skipped, whoever owns them", () => {
  assert.deepEqual(chooseStep(recipe, [], ME), { kind: "create" });
  assert.deepEqual(chooseStep(recipe, [makeSaved({ name: " butter chicken ", tags: [doneTag] })], ME), { kind: "skip" });
  assert.deepEqual(chooseStep(recipe, [makeSaved({ tags: [doneTag], userId: "jim" })], ME), { kind: "skip" });
});

test("our half-finished recipes are found by name or by link", () => {
  assert.deepEqual(chooseStep(recipe, [makeSaved()], ME), { kind: "finish", slug: "butter-chicken" });
  const fromPage = makeSaved({ name: "Best Ever Chicken!", slug: "best-ever", orgURL: recipe.sourceUrl! });
  assert.deepEqual(chooseStep(recipe, [fromPage], ME), { kind: "finish", slug: "best-ever" });
});

test("someone's own recipe with the same name is left alone", () => {
  assert.deepEqual(chooseStep(recipe, [makeSaved({ userId: "jim" })], ME), { kind: "conflict", existingName: "Butter Chicken" });
});

test("a recipe read from its page keeps the page's ingredients, with our list as a note", () => {
  const saved = makeSaved({ orgURL: recipe.sourceUrl!, recipeIngredient: [{ note: "28 oz chicken" }], recipeInstructions: [{ text: "Cook." }] });
  const { changes, usedPage } = buildChanges(recipe, saved, category, [doneTag]);
  assert.equal(usedPage, true);
  assert.equal(changes.recipeIngredient, undefined);
  assert.deepEqual(changes.notes.at(-1), { title: "Shopping list (Food Planner)", text: "- Chicken Thighs (3lbs)\n- rice" });
  assert.deepEqual(changes.tags, [doneTag]);
});

test("otherwise our lines are the ingredients as written, and the link is kept", () => {
  const { changes, usedPage } = buildChanges(recipe, makeSaved(), category, [doneTag]);
  assert.equal(usedPage, false);
  assert.deepEqual(changes.recipeIngredient, [{ note: "Chicken Thighs (3lbs)", quantity: 0 }, { note: "rice", quantity: 0 }]);
  assert.equal(changes.orgURL, recipe.sourceUrl);
  assert.deepEqual(changes.recipeInstructions, []);
  assert.deepEqual(changes.notes, recipe.notes);
});

test("a page with no usable recipe on it falls back to our ingredients", () => {
  const page = { orgURL: recipe.sourceUrl!, recipeIngredient: [{ display: "1 egg" }], recipeInstructions: [{ text: "Cook." }] };
  const unusable = [
    { ...page, recipeInstructions: [] },
    { ...page, recipeIngredient: [{ display: "Could not detect ingredients" }] }, // what Mealie saves
    { ...page, recipeInstructions: [{ text: "Could not detect instructions" }] },
  ];
  for (const saved of unusable) assert.equal(buildChanges(recipe, makeSaved(saved), category, [doneTag]).usedPage, false);
  assert.equal(buildChanges(recipe, makeSaved(page), category, [doneTag]).usedPage, true);
});
