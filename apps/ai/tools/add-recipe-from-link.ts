import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  connectToMealie,
  getIngredientLines,
  KITCHEN_TOOL,
  KitchenError,
  replyFromKitchen,
  type Category,
  type Mealie,
} from "./shared/mealie.ts";

/**
 * Reading the page twice (a check, then the real thing) and fetching its photo can be slow.
 */
const TIMEOUT_MS = 90_000;

/**
 * How long a page that was just checked doesn't need checking again.
 */
const CHECK_STAYS_GOOD_MS = 10 * 60_000;

const PREVIEW_TOOL = "preview_recipe_from_link";

const linkSchema = {
  link: z.string().describe("The recipe page's full address"),
  category: z.string().optional().describe('One of Kitchen\'s categories, like "Dinner". Only if the user names one'),
};

type LinkRequest = { link: string; category?: string | undefined };

/**
 * add_recipe_from_link: has Mealie read a recipe from a web page and save it in Kitchen. The harness
 * runs preview_recipe_from_link first, so the user sees which recipe they're adding.
 *
 * @param server the MCP server to add the tools to
 * @param mealie the recipe app behind Kitchen (tests pass a pretend one)
 */
export function registerAddRecipeFromLink(server: McpServer, mealie: Mealie = connectToMealie()): void {
  /**
   * When each page was last found to have a full recipe, so approving doesn't read it once more.
   */
  const checkedAt = new Map<string, number>();

  /**
   * Checks everything that could go wrong before saving.
   *
   * @returns the link, the category to use, and the recipe on the page (null if it was checked just now)
   * @throws KitchenError if it's already in Kitchen, or there's no full recipe on the page
   */
  async function checkLink({ link, category }: LinkRequest) {
    const { href } = parseLink(link);
    const chosenCategory = category?.trim() ? await findCategory(mealie, category) : null;
    const saved = (await mealie.listRecipes()).find(
      (recipe) => recipe.orgURL && simplifyLink(recipe.orgURL) === simplifyLink(href),
    );
    if (saved) throw new KitchenError(`That recipe is already in Kitchen, as "${saved.name}". Nothing changed.`);
    const wasJustChecked = Date.now() - (checkedAt.get(href) ?? 0) < CHECK_STAYS_GOOD_MS;
    if (wasJustChecked) return { href, chosenCategory };

    // Mealie saves an empty recipe when it can't find one on the page, so check first.
    const page = await mealie.testReadPage(href);
    if (!hasRecipe(page)) {
      throw new KitchenError(
        "Couldn't find a full recipe on that page, so nothing was saved. The site may block readers, or not list its recipe in a way Kitchen understands.",
      );
    }
    checkedAt.set(href, Date.now());
    return { href, chosenCategory, page };
  }

  server.registerTool(
    PREVIEW_TOOL,
    {
      description: "Shows which recipe add_recipe_from_link would save.",
      annotations: { readOnlyHint: true },
      _meta: KITCHEN_TOOL,
      inputSchema: linkSchema,
    },
    async (request) =>
      replyFromKitchen(async () => {
        checkedAt.delete(parseLink(request.link).href); // always read it, to show what's there now
        const { href, chosenCategory, page } = await checkLink(request);
        return describePage(page!, href, chosenCategory);
      }),
  );

  server.registerTool(
    "add_recipe_from_link",
    {
      title: "Add this recipe to Kitchen?",
      description:
        "Save a recipe from a web page into Kitchen, when the user gives a link and wants to keep it. The user " +
        "sees the recipe and approves it before anything is saved, so call this directly instead of asking first. " +
        "Only use a link the user gave you, exactly as they wrote it. You don't need to read the page yourself. If " +
        "they also want something changed, save it first and then use edit_recipe.",
      _meta: {
        ...KITCHEN_TOOL,
        "home-ai/timeout-ms": TIMEOUT_MS,
        "home-ai/preview-tool": PREVIEW_TOOL,
        "home-ai/link-input": "link",
      },
      inputSchema: linkSchema,
    },
    async (request) =>
      replyFromKitchen(async () => {
        const { href, chosenCategory } = await checkLink(request);
        const slug = await mealie.createRecipeFromPage(href);
        if (chosenCategory) await mealie.setCategory(slug, chosenCategory);
        const recipe = await mealie.getRecipe(slug);
        const inCategory = chosenCategory ? ` in ${chosenCategory.name}` : "";
        return `Saved "${recipe.name}" in Kitchen${inCategory}, with ${getIngredientLines(recipe).length} ingredient(s) and ${recipe.recipeInstructions?.length ?? 0} step(s).`;
      }),
  );
}

/**
 * The recipe on a page, for the approval card.
 */
function describePage(page: RecipePage, link: string, category: Category | null): string {
  const ingredients = [page.recipeIngredient].flat();
  return [
    page.name,
    link,
    ...(category ? [`Category: ${category.name}`] : []),
    "",
    `Ingredients (${ingredients.length}):`,
    ...ingredients.map((line) => `• ${line}`),
  ].join("\n");
}

/**
 * @throws KitchenError if it isn't a web address
 */
function parseLink(link: string): URL {
  const url = URL.parse(link.trim());
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw new KitchenError(`"${link}" isn't a web address. Ask the user for the full link.`);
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
 * What Mealie reads from a page: the format recipe sites use to describe a recipe.
 */
type RecipePage = { name: string; recipeIngredient: string[] | string; recipeInstructions: unknown };

/**
 * Whether Mealie found a real recipe on a page: a name, ingredients and steps.
 *
 * @param page what Mealie read, or a message when it found nothing
 */
function hasRecipe(page: unknown): page is RecipePage {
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
  if (!category)
    throw new KitchenError(
      `Kitchen has no category "${name}". It has: ${categories.map((candidate) => candidate.name).join(", ") || "none"}.`,
    );
  return category;
}
