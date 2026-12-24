/**
 * How long Mealie gets to read a web page.
 */
const PAGE_TIMEOUT_MS = 40_000;

export type Category = { id: string; name: string; slug: string };
export type RecipeSummary = {
  id: string;
  slug: string;
  name: string;
  orgURL: string | null;
  recipeCategory: Category[];
};
/**
 * One ingredient line. Mealie can split it into parts, but display is always the whole line.
 */
export type Ingredient = {
  display?: string | null;
  note?: string | null;
  quantity?: number | null;
  unit?: unknown;
  food?: unknown;
};
export type Recipe = RecipeSummary & {
  recipeServings?: number | null;
  recipeIngredient: Ingredient[];
  recipeInstructions: { text: string }[] | null;
  prepTime?: string | null;
  performTime?: string | null; // Mealie's name for cook time
  totalTime?: string | null;
  notes: { title: string; text: string }[] | null;
};
export type Meal = "breakfast" | "lunch" | "dinner" | "side";
export type PlannedMeal = {
  date: string;
  entryType: string;
  title: string;
  text: string;
  recipe: { id: string; slug: string; name: string } | null;
};

/**
 * A Kitchen problem the model can pass on to the user, in plain words.
 */
export class KitchenError extends Error {}

/**
 * Marks a tool as part of Kitchen, so only people who can open Kitchen get it (see
 * harness/registry.ts). Every tool that uses Mealie needs this.
 */
export const KITCHEN_TOOL = { "home-ai/app": "kitchen" };

/**
 * The few things the AI may do in Mealie, through its own account. There's nothing here to
 * delete recipes or remove meals.
 */
export class Mealie {
  #baseUrl: string;
  #token: string;

  /**
   * @param token from `npm run kitchen:connect-ai`; without one, every call says how to connect
   */
  constructor(baseUrl: string, token: string) {
    this.#baseUrl = baseUrl;
    this.#token = token;
  }

  async listRecipes(): Promise<RecipeSummary[]> {
    return (
      await this.#send<{ items: RecipeSummary[] }>("GET", "/api/recipes?perPage=-1&orderBy=name&orderDirection=asc")
    ).items;
  }

  /**
   * Mealie's own search, which also looks inside ingredients.
   */
  async searchRecipes(words: string): Promise<RecipeSummary[]> {
    const query = new URLSearchParams({ search: words, perPage: "50" });
    return (await this.#send<{ items: RecipeSummary[] }>("GET", `/api/recipes?${query}`)).items;
  }

  getRecipe(slug: string): Promise<Recipe> {
    return this.#send("GET", `/api/recipes/${encodeURIComponent(slug)}`);
  }

  /**
   * @param from the first day, like "2026-12-25"
   * @param to the last day, included
   */
  async listMeals(from: string, to: string): Promise<PlannedMeal[]> {
    const query = new URLSearchParams({ start_date: from, end_date: to, perPage: "-1" });
    return (await this.#send<{ items: PlannedMeal[] }>("GET", `/api/households/mealplans?${query}`)).items;
  }

  async addMeal(date: string, meal: Meal, recipeId: string): Promise<void> {
    await this.#send("POST", "/api/households/mealplans", { date, entryType: meal, recipeId });
  }

  async listCategories(): Promise<Category[]> {
    return (await this.#send<{ items: Category[] }>("GET", "/api/organizers/categories?perPage=-1")).items;
  }

  /**
   * Has Mealie read a web page without saving anything.
   *
   * @returns the recipe data it found, or a message when it found none
   */
  testReadPage(url: string): Promise<unknown> {
    return this.#send("POST", "/api/recipes/test-scrape-url", { url }, PAGE_TIMEOUT_MS);
  }

  /**
   * @returns the new recipe's slug, its name in web addresses
   */
  createRecipeFromPage(url: string): Promise<string> {
    return this.#send("POST", "/api/recipes/create/url", { url, includeTags: false }, PAGE_TIMEOUT_MS);
  }

  /**
   * Replaces some of a recipe's fields. Changing the name changes its slug too.
   */
  async updateRecipe(
    slug: string,
    changes: Partial<
      Pick<
        Recipe,
        | "name"
        | "recipeIngredient"
        | "recipeInstructions"
        | "notes"
        | "recipeServings"
        | "prepTime"
        | "performTime"
        | "totalTime"
      >
    >,
  ): Promise<void> {
    await this.#send("PATCH", `/api/recipes/${encodeURIComponent(slug)}`, changes);
  }

  /**
   * @returns the copy's slug
   */
  async copyRecipe(slug: string, name: string): Promise<string> {
    return (await this.#send<Recipe>("POST", `/api/recipes/${encodeURIComponent(slug)}/duplicate`, { name })).slug;
  }

  async setCategory(slug: string, { id, name, slug: categorySlug }: Category): Promise<void> {
    await this.#send("PATCH", `/api/recipes/${encodeURIComponent(slug)}`, {
      recipeCategory: [{ id, name, slug: categorySlug }],
    });
  }

  async #send<T>(method: string, apiPath: string, body?: unknown, timeoutMs = 10_000): Promise<T> {
    if (!this.#token)
      throw new KitchenError(
        "The AI isn't connected to Kitchen yet. Run `npm run kitchen:connect-ai`, then restart the server.",
      );
    let response: Response;
    try {
      response = await fetch(this.#baseUrl + apiPath, {
        method,
        headers: { authorization: `Bearer ${this.#token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if ((error as Error).name === "TimeoutError") throw new KitchenError("Kitchen took too long to answer.");
      throw new KitchenError("Kitchen isn't running. Open OrbStack or Docker Desktop, then restart home-ai.");
    }
    if (response.status === 403)
      throw new KitchenError("Kitchen didn't allow that. The recipe may be locked by its owner.");
    if (response.status === 401)
      throw new KitchenError(
        "Kitchen no longer accepts the AI's token. Run `npm run kitchen:connect-ai` again, then restart the server.",
      );
    if (!response.ok) throw new KitchenError(`Kitchen answered with an error (${response.status}).`);
    return (await response.json()) as T;
  }
}

/**
 * What to buy for a recipe: your own list when the recipe has a note called "Shopping list…", or else
 * its ingredients.
 */
export function getShoppingLines(recipe: Recipe): string[] {
  const ownList = recipe.notes?.find((note) => note.title.toLowerCase().startsWith("shopping list"));
  if (ownList)
    return ownList.text
      .split("\n")
      .map((line) => line.replace(/^[\s\-*•]+/, "").trim())
      .filter(Boolean);
  return getIngredientLines(recipe);
}

export function getIngredientLines(recipe: Recipe): string[] {
  return recipe.recipeIngredient.map(getIngredientText).filter(Boolean);
}

export function getIngredientText(ingredient: Ingredient): string {
  return (ingredient.display || ingredient.note || "").trim();
}

/**
 * Mealie, using the address and token the harness passes to the tool server.
 */
export function connectToMealie(): Mealie {
  return new Mealie(process.env.HOME_AI_MEALIE_URL ?? "http://127.0.0.1:9000", process.env.HOME_AI_KITCHEN_TOKEN ?? "");
}

/**
 * Runs a Kitchen tool's work and turns the result, or the failure, into an MCP reply.
 */
export async function replyFromKitchen(work: () => Promise<string>) {
  try {
    return { content: [{ type: "text" as const, text: await work() }] };
  } catch (error) {
    const message =
      error instanceof KitchenError ? error.message : `Something went wrong with Kitchen: ${(error as Error).message}`;
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}
