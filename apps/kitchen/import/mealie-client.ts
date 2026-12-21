// The few Mealie API calls the import needs. The full list is at http://127.0.0.1:9000/docs.

export type Organizer = { id: string; name: string; slug: string };
export type RecipeSummary = { slug: string; name: string; userId: string; orgURL: string | null; tags: Organizer[] };
export type Recipe = RecipeSummary & {
  recipeIngredient: { note?: string | null; display?: string }[];
  recipeInstructions: { text: string }[];
  notes: { title: string; text: string }[];
};
export type RecipeChanges = {
  name: string;
  orgURL?: string;
  recipeCategory: Organizer[];
  tags: Organizer[];
  recipeIngredient?: { note: string; quantity: number }[];
  recipeInstructions?: { text: string }[];
  notes: { title: string; text: string }[];
};

export class MealieClient {
  #baseUrl: string;
  #token: string;

  constructor(baseUrl: string, token: string) {
    this.#baseUrl = baseUrl;
    this.#token = token;
  }

  getUser(): Promise<{ id: string; username: string; admin: boolean }> {
    return this.#send("GET", "/api/users/self");
  }

  async listRecipes(): Promise<RecipeSummary[]> {
    return (await this.#send<{ items: RecipeSummary[] }>("GET", "/api/recipes?perPage=-1")).items;
  }

  getRecipe(slug: string): Promise<Recipe> {
    return this.#send("GET", `/api/recipes/${encodeURIComponent(slug)}`);
  }

  /**
   * @returns the new recipe's slug, its name in web addresses
   */
  createRecipe(name: string): Promise<string> {
    return this.#send("POST", "/api/recipes", { name });
  }

  /**
   * Has Mealie read a recipe from a web page.
   *
   * @returns the new recipe's slug
   * @throws if the site can't be read or has no recipe on it
   */
  createRecipeFromPage(url: string): Promise<string> {
    return this.#send("POST", "/api/recipes/create/url", { url, includeTags: false });
  }

  /**
   * Changes some of a recipe's fields, all at once. Changing the name changes the slug too.
   */
  updateRecipe(slug: string, changes: RecipeChanges): Promise<Recipe> {
    return this.#send("PATCH", `/api/recipes/${encodeURIComponent(slug)}`, changes);
  }

  /**
   * Finds a category or tag by name, or makes it.
   */
  async getOrCreateOrganizer(kind: "categories" | "tags", name: string): Promise<Organizer> {
    const { items } = await this.#send<{ items: Organizer[] }>("GET", `/api/organizers/${kind}?perPage=-1`);
    const existing = items.find((item) => item.name.toLowerCase() === name.toLowerCase());
    const { id, name: savedName, slug } = existing ?? (await this.#send<Organizer>("POST", `/api/organizers/${kind}`, { name }));
    return { id, name: savedName, slug };
  }

  async #send<T>(method: string, apiPath: string, body?: unknown): Promise<T> {
    const response = await fetch(this.#baseUrl + apiPath, {
      method,
      headers: { authorization: `Bearer ${this.#token}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(90_000), // reading a web page can be slow
    });
    if (!response.ok) throw new Error(`Mealie answered ${response.status} to ${method} ${apiPath}`);
    return (await response.json()) as T;
  }
}
