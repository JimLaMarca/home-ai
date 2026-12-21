export type RecipeSummary = {
  id: string;
  slug: string;
  name: string;
  orgURL: string | null;
  recipeCategory: { id: string; name: string; slug: string }[];
};
export type Recipe = RecipeSummary & {
  recipeServings?: number | null;
  recipeIngredient: { display?: string | null; note?: string | null }[];
  recipeInstructions: { text: string }[] | null;
  notes: { title: string; text: string }[] | null;
};
export type Meal = "breakfast" | "lunch" | "dinner" | "side";
export type PlannedMeal = { date: string; entryType: string; title: string; text: string; recipe: { id: string; slug: string; name: string } | null };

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
 * The few things the AI may do in Mealie, through its own account. There's nothing here to edit or
 * delete recipes, or to remove meals.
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
    return (await this.#send<{ items: RecipeSummary[] }>("GET", "/api/recipes?perPage=-1&orderBy=name&orderDirection=asc")).items;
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

  async #send<T>(method: string, apiPath: string, body?: unknown, timeoutMs = 10_000): Promise<T> {
    if (!this.#token) throw new KitchenError("The AI isn't connected to Kitchen yet. Run `npm run kitchen:connect-ai`, then restart the server.");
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
      throw new KitchenError("Kitchen isn't running. Start it with `npm run kitchen:up`.");
    }
    if (response.status === 401) throw new KitchenError("Kitchen no longer accepts the AI's token. Run `npm run kitchen:connect-ai` again, then restart the server.");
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
  if (ownList) return ownList.text.split("\n").map((line) => line.replace(/^[\s\-*•]+/, "").trim()).filter(Boolean);
  return getIngredientLines(recipe);
}

export function getIngredientLines(recipe: Recipe): string[] {
  return recipe.recipeIngredient.map((ingredient) => (ingredient.display || ingredient.note || "").trim()).filter(Boolean);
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
    const message = error instanceof KitchenError ? error.message : `Something went wrong with Kitchen: ${(error as Error).message}`;
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}
