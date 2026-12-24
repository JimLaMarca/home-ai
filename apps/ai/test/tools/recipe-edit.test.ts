import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipe } from "../../tools/shared/mealie.ts";
import { planRecipeEdit } from "../../tools/shared/recipe-edit.ts";

const butterChicken: Recipe = {
  id: "1",
  slug: "butter-chicken",
  name: "Butter Chicken",
  orgURL: null,
  recipeCategory: [],
  recipeIngredient: [
    { display: "28 oz chicken thighs", note: "28 oz chicken thighs", quantity: 0 },
    {
      display: "1 cup heavy cream, cold",
      note: "cold",
      quantity: 1,
      unit: { name: "cup" },
      food: { name: "heavy cream" },
    },
    { display: "1 tsp salt", note: "1 tsp salt", quantity: 0 },
  ],
  recipeInstructions: [{ text: "Brown the chicken." }, { text: "Stir the cream through. Cream makes it rich." }],
  notes: [{ title: "Shopping list (Food Planner)", text: "- Chicken Thighs (3lbs)\n- Heavy cream" }],
};

test("swaps an ingredient in the ingredients, steps and shopping list, and leaves the rest alone", () => {
  const replacements = [
    { find: "heavy cream", replaceWith: "plain yogurt" },
    { find: "cream", replaceWith: "yogurt" },
  ];
  const { fields, summary } = planRecipeEdit(butterChicken, { replacements });
  assert.deepEqual(fields.recipeIngredient[1], {
    display: "1 cup plain yogurt, cold",
    note: "1 cup plain yogurt, cold",
    quantity: 0,
    unit: null,
    food: null,
  });
  assert.equal(fields.recipeIngredient[0], butterChicken.recipeIngredient[0]);
  assert.equal(fields.recipeInstructions![1]!.text, "Stir the yogurt through. Yogurt makes it rich.");
  assert.equal(fields.notes![0]!.text, "- Chicken Thighs (3lbs)\n- Plain yogurt");
  assert.match(summary, /Ingredient\n- 1 cup heavy cream, cold\n\+ 1 cup plain yogurt, cold/);
  assert.ok(!summary.includes("Still says"));
});

test("points out lines that still mention what was swapped", () => {
  const { summary } = planRecipeEdit(butterChicken, {
    replacements: [{ find: "heavy cream", replaceWith: "plain yogurt" }],
  });
  assert.match(summary, /Still says "cream" in step 2: Stir the cream through/);
});

test("only replaces whole words, and never replaces a replacement", () => {
  const recipe = { ...butterChicken, recipeInstructions: [{ text: "Add oil. Boil it." }], notes: [] };
  const { fields } = planRecipeEdit(recipe, {
    replacements: [
      { find: "oil", replaceWith: "salt" },
      { find: "salt", replaceWith: "sugar" },
    ],
  });
  assert.equal(fields.recipeInstructions![0]!.text, "Add salt. Boil it.");
  assert.equal(fields.recipeIngredient[2]!.display, "1 tsp sugar");
});

test("can take words out, along with their comma", () => {
  const { fields } = planRecipeEdit(butterChicken, {
    replacements: [
      { find: ", cold", replaceWith: "" },
      { find: "28 oz", replaceWith: "" },
    ],
  });
  assert.equal(fields.recipeIngredient[1]!.display, "1 cup heavy cream");
  assert.equal(fields.recipeIngredient[0]!.display, "chicken thighs");
});

test("adds, removes and renames", () => {
  const { fields, summary } = planRecipeEdit(butterChicken, {
    newName: "Lighter Butter Chicken",
    addIngredients: ["1 lime"],
    removeIngredients: ["1 TSP salt"],
  });
  assert.deepEqual(
    fields.recipeIngredient.map((ingredient) => ingredient.display ?? ingredient.note),
    ["28 oz chicken thighs", "1 cup heavy cream, cold", "1 lime"],
  );
  assert.match(summary, /Name\n- Butter Chicken\n\+ Lighter Butter Chicken/);
});

test("refuses words and lines that aren't there, and edits that change nothing", () => {
  assert.throws(
    () => planRecipeEdit(butterChicken, { replacements: [{ find: "milk", replaceWith: "eggnog" }] }),
    /doesn't say "milk"/,
  );
  assert.throws(() => planRecipeEdit(butterChicken, { removeIngredients: ["salt"] }), /no ingredient line "salt"/);
  assert.throws(() => planRecipeEdit(butterChicken, {}), /wouldn't change anything/);
});

test("adds a new note after the ones already there", () => {
  const { fields, summary } = planRecipeEdit(butterChicken, {
    addNotes: [{ title: "Cooking time", text: "Takes 10 minutes longer.\nCheck it early." }, { text: "  " }],
  });
  assert.deepEqual(fields.notes!.slice(0, -1), butterChicken.notes ?? []);
  assert.deepEqual(fields.notes!.at(-1), { title: "Cooking time", text: "Takes 10 minutes longer.\nCheck it early." });
  assert.match(summary, /New note, Cooking time\n\+ Takes 10 minutes longer\.[\s\S]*\+ Check it early\./);
  assert.deepEqual(fields.recipeIngredient, butterChicken.recipeIngredient);
});

test("adds and removes steps by the numbers read_recipe shows", () => {
  const recipe = {
    ...butterChicken,
    recipeInstructions: [{ text: "One." }, { text: "" }, { text: "Two." }, { text: "Three." }],
  };
  const { fields, summary } = planRecipeEdit(recipe, {
    removeSteps: [2],
    addSteps: [{ text: "Start.", afterStep: 0 }, { text: "Instead of two.", afterStep: 2 }, { text: "End." }],
  });
  assert.deepEqual(
    fields.recipeInstructions!.map((step) => step.text),
    ["Start.", "One.", "", "Instead of two.", "Three.", "End."],
  );
  assert.match(
    summary,
    /New step, first\n\+ Start\.[\s\S]*Step 2, removed\n- Two\.[\s\S]*New step, after step 2\n\+ Instead of two\.[\s\S]*New step, at the end\n\+ End\./,
  );
  assert.throws(() => planRecipeEdit(recipe, { removeSteps: [4] }), /no step 4\. It has 3/);
  assert.throws(() => planRecipeEdit(recipe, { addSteps: [{ text: "x", afterStep: 9 }] }), /no step 9/);
});

test("sets servings and times, and only the ones given", () => {
  const { fields, summary } = planRecipeEdit(
    { ...butterChicken, recipeServings: 4 },
    { servings: 8, cookTime: "40 minutes" },
  );
  assert.equal(fields.recipeServings, 8);
  assert.equal(fields.performTime, "40 minutes");
  assert.ok(!("prepTime" in fields));
  assert.match(summary, /Servings\n- 4\n\+ 8\n\nCook time\n\+ 40 minutes/);
  assert.throws(
    () => planRecipeEdit({ ...butterChicken, recipeServings: 4 }, { servings: 4 }),
    /wouldn't change anything/,
  );
});
