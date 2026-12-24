import { KitchenError, type Mealie, type RecipeSummary } from "./mealie.ts";

/**
 * Words that say nothing about the dish.
 */
const FILLER_WORDS = new Set([
  "a",
  "an",
  "and",
  "the",
  "with",
  "of",
  "in",
  "on",
  "for",
  "to",
  "or",
  "recipe",
  "recipes",
]);

/**
 * Splits text into plain lowercase words: no accents, punctuation or filler words.
 */
function splitIntoWords(text: string): string[] {
  const plain = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "");
  return plain.split(/[^a-z0-9]+/).filter((word) => word && !FILLER_WORDS.has(word));
}

/**
 * Counts how many letters have to change to turn one word into the other.
 */
function countLetterChanges(first: string, second: string): number {
  let previousRow = Array.from({ length: second.length + 1 }, (_, column) => column);
  for (let row = 1; row <= first.length; row++) {
    const currentRow = [row];
    for (let column = 1; column <= second.length; column++) {
      const replaceCost = previousRow[column - 1]! + (first[row - 1] === second[column - 1] ? 0 : 1);
      currentRow.push(Math.min(previousRow[column]! + 1, currentRow[column - 1]! + 1, replaceCost));
    }
    previousRow = currentRow;
  }
  return previousRow[second.length]!;
}

/**
 * Whether two words are close enough: "tomato" and "tomatoes", or a typo like "mozzerella".
 */
function isSimilarWord(first: string, second: string): boolean {
  if (first === second) return true;
  const shortest = Math.min(first.length, second.length);
  if (shortest >= 4 && (first.startsWith(second) || second.startsWith(first))) return true;
  if (shortest < 5) return false;
  return countLetterChanges(first, second) <= (shortest >= 8 ? 2 : 1);
}

/**
 * Finds recipes whose names share words with what was asked for, best match first. Forgives small
 * typos and plurals.
 */
export function matchRecipeNames<T extends { name: string }>(recipes: T[], wanted: string): T[] {
  const wantedWords = splitIntoWords(wanted);
  return recipes
    .map((recipe) => {
      const nameWords = splitIntoWords(recipe.name);
      const matchCount = wantedWords.filter((word) =>
        nameWords.some((nameWord) => isSimilarWord(word, nameWord)),
      ).length;
      return { recipe, matchCount, extraWords: nameWords.length - matchCount };
    })
    .filter(({ matchCount }) => matchCount > 0 && matchCount >= wantedWords.length / 2)
    .sort((first, second) => second.matchCount - first.matchCount || first.extraWords - second.extraWords)
    .map(({ recipe }) => recipe);
}

/**
 * Finds the one recipe with this name. Only capitals and spacing may differ, so what the user
 * approves is what gets used.
 *
 * @throws KitchenError naming close matches when there's no such recipe, or more than one
 */
export async function findRecipeByName(mealie: Mealie, name: string): Promise<RecipeSummary> {
  const simplify = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
  const recipes = await mealie.listRecipes();
  const matches = recipes.filter((recipe) => simplify(recipe.name) === simplify(name));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1)
    throw new KitchenError(
      `Kitchen has ${matches.length} recipes named "${name}". Ask the user to rename one of them in Kitchen.`,
    );
  const closest = matchRecipeNames(recipes, name)
    .slice(0, 5)
    .map((recipe) => `"${recipe.name}"`);
  throw new KitchenError(
    closest.length > 0
      ? `Kitchen has no recipe named exactly "${name}". Close matches: ${closest.join(", ")}. Use the exact name.`
      : `Kitchen has no recipe named "${name}". Tell the user instead of picking another one.`,
  );
}
