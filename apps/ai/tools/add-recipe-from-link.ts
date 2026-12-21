import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { connectToMealie, getIngredientLines, KITCHEN_TOOL, KitchenError, replyFromKitchen, type Category, type Mealie } from "./shared/mealie.ts";

/**
 * Reading the page twice (a check, then the real thing) and fetching its photo can be slow.
 */
const TIMEOUT_MS = 90_000;

/**
 * add_recipe_from_link: has Mealie read a recipe from a web page and save it in Kitchen.
 *
 * @param server the MCP server to add the tool to
 * @param mealie the recipe app behind Kitchen (tests pass a pretend one)
 */
export function registerAddRecipeFromLink(server: McpServer, mealie: Mealie = connectToMealie()): void {
  server.registerTool(
    "add_recipe_from_link",
    {
      description:
        "Save a recipe from a web page into Kitchen, when the user gives a link and wants to keep it. The user " +
        "approves the link before anything is saved, so call this directly instead of asking first. Only use a link " +
        "the user gave you, exactly as they wrote it. You don't need to read the page yourself.",
      _meta: { ...KITCHEN_TOOL, "home-ai/timeout-ms": TIMEOUT_MS },
      inputSchema: {
        link: z.string().describe("The recipe page's full address"),
        category: z.string().optional().describe("One of Kitchen's categories, like \"Dinner\". Only if the user names one"),
      },
    },
    async ({ link, category }) =>
      replyFromKitchen(async () => {
        const url = parseLink(link);
        const chosenCategory = category?.trim() ? await findCategory(mealie, category) : null;
        const saved = (await mealie.listRecipes()).find((recipe) => recipe.orgURL && simplifyLink(recipe.orgURL) === simplifyLink(url.href));
        if (saved) return `That recipe is already in Kitchen, as "${saved.name}". Nothing changed.`;

        // Mealie saves an empty recipe when it can't find one on the page, so check first.
        if (!hasRecipe(await mealie.testReadPage(url.href))) {
          throw new KitchenError("Couldn't find a full recipe on that page, so nothing was saved. The site may block readers, or not list its recipe in a way Kitchen understands.");
        }
        const slug = await mealie.createRecipeFromPage(url.href);
        if (chosenCategory) await mealie.setCategory(slug, chosenCategory);
        const recipe = await mealie.getRecipe(slug);
        const inCategory = chosenCategory ? ` in ${chosenCategory.name}` : "";
        return `Saved "${recipe.name}" in Kitchen${inCategory}, with ${getIngredientLines(recipe).length} ingredient(s) and ${recipe.recipeInstructions?.length ?? 0} step(s).`;
      }),
  );
}

/**
 * @throws KitchenError if it isn't a web address
 */
function parseLink(link: string): URL {
  const url = URL.parse(link.trim());
  if (!url || !["http:", "https:"].includes(url.protocol)) throw new KitchenError(`"${link}" isn't a web address. Ask the user for the full link.`);
  return url;
}

/**
 * Reduces a link to the part that names the page, so the same recipe shared from two places counts
 * as one: no "www.", tracking codes, "#section" or ending slash.
 */
export function simplifyLink(link: string): string {
  const url = URL.parse(link);
  if (!url) return link;
  for (const name of [...url.searchParams.keys()]) {
    if (/^(utm_.*|ref|fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
  }
  return url.host.replace(/^www\./, "") + url.pathname.replace(/\/+$/, "") + url.search;
}

/**
 * Whether Mealie found a real recipe on a page: a name, ingredients and steps.
 *
 * @param page what Mealie read, in the format recipe sites use, or a message when it found nothing
 */
function hasRecipe(page: unknown): boolean {
  if (typeof page !== "object" || page === null) return false;
  const { name, recipeIngredient, recipeInstructions } = page as Record<string, unknown>;
  const hasContent = (value: unknown) => (Array.isArray(value) || typeof value === "string") && value.length > 0;
  return hasContent(name) && hasContent(recipeIngredient) && hasContent(recipeInstructions);
}

/**
 * Finds one of Kitchen's categories by name. The AI can't make new ones.
 */
async function findCategory(mealie: Mealie, name: string): Promise<Category> {
  const categories = await mealie.listCategories();
  const category = categories.find((candidate) => candidate.name.toLowerCase() === name.trim().toLowerCase());
  if (!category) throw new KitchenError(`Kitchen has no category "${name}". It has: ${categories.map((candidate) => candidate.name).join(", ") || "none"}.`);
  return category;
}
