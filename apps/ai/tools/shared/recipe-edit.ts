import { getIngredientText, KitchenError, type Recipe } from "./mealie.ts";

/**
 * What to change in a recipe. Replacements apply to its ingredients, steps and notes.
 */
export type RecipeEdit = {
  newName?: string | undefined;
  replacements?: { find: string; replaceWith: string }[] | undefined;
  addIngredients?: string[] | undefined;
  removeIngredients?: string[] | undefined;
  addNotes?: { title?: string | undefined; text: string }[] | undefined;
  /**
   * Step numbers are the ones read_recipe shows. afterStep 0 puts it first; left out, it goes last.
   */
  addSteps?: { text: string; afterStep?: number | undefined }[] | undefined;
  removeSteps?: number[] | undefined;
  servings?: number | undefined;
  prepTime?: string | undefined;
  cookTime?: string | undefined;
  totalTime?: string | undefined;
};

type EditedFields = Pick<Recipe, "recipeIngredient" | "recipeInstructions" | "notes"> &
  Partial<Pick<Recipe, "recipeServings" | "prepTime" | "performTime" | "totalTime">>;

/**
 * Adds one change to the summary. before is null for something new, after is null for something removed.
 */
type RecordChange = (heading: string, before: string | null, after: string | null) => void;

/**
 * Works out an edit without saving anything.
 *
 * @returns the edited fields to save, and a summary with "- " before the old lines and "+ " before
 *   the new ones
 * @throws KitchenError if something to replace or remove isn't in the recipe, or nothing would change
 */
export function planRecipeEdit(recipe: Recipe, edit: RecipeEdit): { fields: EditedFields; summary: string } {
  const replacements = (edit.replacements ?? []).filter(({ find }) => find.trim());
  const removals = (edit.removeIngredients ?? []).map(simplify);
  const replaceText = makeReplacer(replacements);
  const summary: string[] = [];
  const recordChange: RecordChange = (heading, before, after) => {
    summary.push("", heading, ...(before === null ? [] : [`- ${before}`]), ...(after === null ? [] : [`+ ${after}`]));
  };

  checkReplacementsFit(recipe, replacements);
  const missing = (edit.removeIngredients ?? []).filter(
    (line) => !recipe.recipeIngredient.some((ingredient) => simplify(getIngredientText(ingredient)) === simplify(line)),
  );
  if (missing.length > 0)
    throw new KitchenError(
      `The recipe has no ingredient line "${missing.join('", "')}". Use the exact line read_recipe shows.`,
    );

  if (edit.newName?.trim() && edit.newName.trim() !== recipe.name)
    recordChange("Name", recipe.name, edit.newName.trim());

  const recipeIngredient = recipe.recipeIngredient.flatMap((ingredient) => {
    const before = getIngredientText(ingredient);
    if (before && removals.includes(simplify(before))) {
      recordChange("Ingredient", before, null);
      return [];
    }
    const after = replaceText(before);
    if (after === before) return [ingredient];
    recordChange("Ingredient", before, after);
    // The whole new line goes in the note, so an amount or food Mealie split out can't show twice.
    return [{ ...ingredient, quantity: 0, unit: null, food: null, note: after, display: after }];
  });
  for (const line of (edit.addIngredients ?? []).map((text) => text.trim()).filter(Boolean)) {
    recordChange("Ingredient", null, line);
    recipeIngredient.push({ quantity: 0, note: line });
  }

  const recipeInstructions = editSteps(recipe, edit, replaceText, recordChange);
  const notes = (recipe.notes ?? []).map((note) => {
    const text = replaceText(note.text);
    if (text !== note.text) {
      const newLines = text.split("\n");
      note.text.split("\n").forEach((line, index) => {
        if (line !== newLines[index])
          recordChange(`Note, ${note.title || "untitled"}`, removeBullet(line), removeBullet(newLines[index] ?? ""));
      });
    }
    return { ...note, text };
  });
  for (const { title = "", text } of edit.addNotes ?? []) {
    if (!text.trim()) continue;
    for (const line of text
      .trim()
      .split("\n")
      .filter((line) => line.trim())) {
      recordChange(`New note, ${title.trim() || "untitled"}`, null, removeBullet(line));
    }
    notes.push({ title: title.trim(), text: text.trim() });
  }

  const details = editDetails(recipe, edit, recordChange);
  if (summary.length === 0) throw new KitchenError("That wouldn't change anything in the recipe.");
  const fields = { recipeIngredient, recipeInstructions, notes, ...details };
  return { fields, summary: [...summary, ...describeLeftovers(fields, replacements)].join("\n").trim() };
}

/**
 * Rewords, removes and adds steps. Numbers count the steps read_recipe shows, so blank ones are
 * skipped, and they all mean the recipe as it was before this edit.
 *
 * @throws KitchenError if there's no step with one of the numbers
 */
function editSteps(
  recipe: Recipe,
  edit: RecipeEdit,
  replaceText: (text: string) => string,
  recordChange: RecordChange,
): { text: string }[] {
  const oldSteps = recipe.recipeInstructions ?? [];
  const stepCount = oldSteps.filter((step) => step.text.trim()).length;
  const removals = new Set(edit.removeSteps ?? []);
  const additions = (edit.addSteps ?? []).filter(({ text }) => text.trim());
  checkStepNumbers([...removals], 1, stepCount);
  checkStepNumbers(
    additions.map(({ afterStep }) => afterStep ?? stepCount),
    0,
    stepCount,
  );

  const newSteps: { text: string }[] = [];
  const addStepsAfter = (stepNumber: number) => {
    for (const { text, afterStep = stepCount } of additions) {
      if (afterStep !== stepNumber) continue;
      const where = stepNumber === 0 ? "first" : stepNumber === stepCount ? "at the end" : `after step ${stepNumber}`;
      recordChange(`New step, ${where}`, null, text.trim());
      newSteps.push({ text: text.trim() });
    }
  };

  let stepNumber = 0;
  addStepsAfter(0);
  for (const step of oldSteps) {
    if (!step.text.trim()) {
      newSteps.push(step);
      continue;
    }
    stepNumber++;
    if (removals.has(stepNumber)) {
      recordChange(`Step ${stepNumber}, removed`, step.text, null);
    } else {
      const text = replaceText(step.text);
      if (text !== step.text) recordChange(`Step ${stepNumber}`, step.text, text);
      newSteps.push({ ...step, text });
    }
    addStepsAfter(stepNumber);
  }
  return newSteps;
}

function checkStepNumbers(stepNumbers: number[], lowest: number, highest: number): void {
  const wrong = stepNumbers.find(
    (stepNumber) => !Number.isInteger(stepNumber) || stepNumber < lowest || stepNumber > highest,
  );
  if (wrong !== undefined) throw new KitchenError(`The recipe has no step ${wrong}. It has ${highest} steps.`);
}

/**
 * Changes servings and times.
 *
 * @returns only the fields that change
 */
function editDetails(recipe: Recipe, edit: RecipeEdit, recordChange: RecordChange): Partial<EditedFields> {
  const changes: Partial<EditedFields> = {};
  if (edit.servings !== undefined && edit.servings > 0 && edit.servings !== recipe.recipeServings) {
    recordChange("Servings", recipe.recipeServings ? String(recipe.recipeServings) : null, String(edit.servings));
    changes.recipeServings = edit.servings;
  }
  const times = [
    ["Prep time", "prepTime", edit.prepTime],
    ["Cook time", "performTime", edit.cookTime],
    ["Total time", "totalTime", edit.totalTime],
  ] as const;
  for (const [label, field, value] of times) {
    const after = value?.trim();
    if (!after || after === recipe[field]) continue;
    recordChange(label, recipe[field] || null, after);
    changes[field] = after;
  }
  return changes;
}

/**
 * Builds a function that makes every replacement in one go, so a new word never gets replaced again.
 * Longer matches win ("heavy cream" before "cream"), only whole words count, and a capital first
 * letter stays a capital.
 */
function makeReplacer(replacements: { find: string; replaceWith: string }[]): (text: string) => string {
  if (replacements.length === 0) return (text) => text;
  const newTexts = new Map(
    replacements.map(({ find, replaceWith }) => [find.trim().toLowerCase(), replaceWith.trim()]),
  );
  const longestFirst = [...newTexts.keys()].sort((first, second) => second.length - first.length);
  const pattern = makeWordPattern(longestFirst);
  return (text) => {
    const replaced = text.replace(pattern, (match) => {
      const newText = newTexts.get(match.toLowerCase()) ?? match;
      const startsWithCapital = /^\p{Lu}/u.test(match);
      return startsWithCapital ? newText.charAt(0).toUpperCase() + newText.slice(1) : newText;
    });
    // Taking words out can leave two spaces, or one before a comma.
    return replaced === text
      ? text
      : replaced
          .replace(/ {2,}/g, " ")
          .replace(/ +([,.;])/g, "$1")
          .trim();
  };
}

/**
 * Matches any of these texts as whole words, whatever the capitals. An end that's punctuation, like
 * the comma in ", chopped", can touch a word.
 */
function makeWordPattern(texts: string[]): RegExp {
  const patterns = texts.map((text) => {
    const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const start = /^[\p{L}\p{N}]/u.test(text) ? "(?<![\\p{L}\\p{N}])" : "";
    const end = /[\p{L}\p{N}]$/u.test(text) ? "(?![\\p{L}\\p{N}])" : "";
    return start + escaped + end;
  });
  return new RegExp(patterns.join("|"), "giu");
}

/**
 * @throws KitchenError naming anything to replace that isn't in the recipe
 */
function checkReplacementsFit(recipe: Recipe, replacements: { find: string }[]): void {
  const allText = listLines(recipe)
    .map(({ text }) => text)
    .join("\n");
  const missing = replacements.filter(({ find }) => !makeWordPattern([find.trim()]).test(allText));
  if (missing.length === 0) return;
  throw new KitchenError(
    `The recipe doesn't say "${missing.map(({ find }) => find).join('" or "')}". Use words exactly as read_recipe shows them.`,
  );
}

/**
 * Points out lines that may have been missed: after replacing "whole milk", a step can still say
 * "the milk".
 */
function describeLeftovers(fields: EditedFields, replacements: { find: string; replaceWith: string }[]): string[] {
  const leftovers = new Set<string>();
  for (const { find, replaceWith } of replacements) {
    const mainWord = find.trim().split(/\s+/).at(-1)!;
    if (mainWord.length < 3 || makeWordPattern([mainWord]).test(replaceWith)) continue;
    for (const { where, text } of listLines(fields)) {
      if (makeWordPattern([mainWord]).test(text)) leftovers.add(`Still says "${mainWord}" in ${where}: ${text}`);
    }
  }
  return leftovers.size > 0 ? ["", ...leftovers] : [];
}

function listLines(fields: EditedFields): { where: string; text: string }[] {
  return [
    ...fields.recipeIngredient.map((ingredient) => ({ where: "an ingredient", text: getIngredientText(ingredient) })),
    ...(fields.recipeInstructions ?? []).map((step, index) => ({ where: `step ${index + 1}`, text: step.text })),
    ...(fields.notes ?? []).map((note) => ({ where: `the note "${note.title}"`, text: note.text })),
  ];
}

/**
 * Takes off a list bullet, which would look like one of the summary's own "- " marks.
 */
function removeBullet(line: string): string {
  return line.replace(/^\s*[-*•]\s+/, "");
}

function simplify(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}
