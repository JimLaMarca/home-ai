import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { findRecipeByName } from "./shared/find-recipe.ts";
import {
  connectToMealie,
  KITCHEN_TOOL,
  KitchenError,
  replyFromKitchen,
  type Mealie,
  type Recipe,
} from "./shared/mealie.ts";
import { planRecipeEdit, type RecipeEdit } from "./shared/recipe-edit.ts";

const PREVIEW_TOOL = "preview_recipe_edit";

const editSchema = {
  recipe: z.string().describe("The recipe's exact name, as search_recipes shows it"),
  replacements: z
    .array(z.object({ find: z.string().describe("Words exactly as the recipe has them"), replaceWith: z.string() }))
    .optional()
    .describe("Swaps words everywhere in the ingredients, steps and notes"),
  addIngredients: z.array(z.string()).optional().describe("New ingredient lines, with amounts"),
  removeIngredients: z.array(z.string()).optional().describe("Whole ingredient lines to take out, exactly as shown"),
  addNotes: z
    .array(
      z.object({ title: z.string().optional().describe('A short heading, like "Cooking time"'), text: z.string() }),
    )
    .optional()
    .describe("New notes for the recipe's Notes section, like tips or cooking times. Use the user's own details"),
  addSteps: z
    .array(
      z.object({
        text: z.string(),
        afterStep: z.coerce
          .number()
          .int()
          .optional()
          .describe("The step number it follows, as read_recipe shows. 0 puts it first. Leave out to put it last"),
      }),
    )
    .optional()
    .describe("Brand new steps"),
  removeSteps: z
    .array(z.coerce.number().int())
    .optional()
    .describe("Numbers of whole steps to take out, as read_recipe shows"),
  servings: z.coerce.number().optional().describe("How many it serves"),
  prepTime: z.string().optional().describe('Like "20 minutes"'),
  cookTime: z.string().optional().describe('Like "1 hour 10 minutes"'),
  totalTime: z.string().optional(),
  newName: z
    .string()
    .optional()
    .describe(
      'Written like a title. Set this whenever the user says what the recipe should be or be called, like "make it eggnog cinnamon rolls"',
    ),
  saveAsCopy: z
    .boolean()
    .optional()
    .describe("Leave the recipe alone and save the changed version under newName. Only if the user asks for a copy"),
};

type EditRequest = RecipeEdit & { recipe: string; saveAsCopy?: boolean | undefined };

/**
 * edit_recipe: changes one of the user's recipes in place, or saves a changed copy. The harness runs
 * preview_recipe_edit first and shows the user the old and new lines to approve.
 *
 * @param server the MCP server to add the tools to
 * @param mealie the recipe app behind Kitchen (tests pass a pretend one)
 */
export function registerEditRecipe(server: McpServer, mealie: Mealie = connectToMealie()): void {
  /**
   * What each previewed edit looked like, by its request, until it's saved.
   */
  const previews = new Map<string, string>();

  async function planEdit(
    request: EditRequest,
  ): Promise<{ recipe: Recipe; fields: ReturnType<typeof planRecipeEdit>["fields"]; summary: string }> {
    const { slug } = await findRecipeByName(mealie, request.recipe);
    const recipe = await mealie.getRecipe(slug);
    await checkNewName(mealie, recipe, request);
    const { fields, summary } = planRecipeEdit(recipe, request);
    const heading = request.saveAsCopy ? `New copy of ${recipe.name}. The original stays as it is.` : recipe.name;
    return { recipe, fields, summary: `${heading}\n\n${summary}` };
  }

  server.registerTool(
    PREVIEW_TOOL,
    {
      description: "Shows what edit_recipe would change.",
      annotations: { readOnlyHint: true },
      _meta: KITCHEN_TOOL,
      inputSchema: editSchema,
    },
    async (request) =>
      replyFromKitchen(async () => {
        const { summary } = await planEdit(request);
        previews.set(JSON.stringify(request), summary);
        return summary;
      }),
  );

  server.registerTool(
    "edit_recipe",
    {
      title: "Change this recipe in Kitchen?",
      description:
        "Change one of the user's recipes in Kitchen: swap, add or remove ingredients, add or remove steps, add a note, set servings and times, or rename it. It changes the " +
        "recipe itself unless saveAsCopy is set. Read the recipe with read_recipe first, and put every change in one call. For a swap, list every way " +
        'the recipe says it: to swap heavy cream, replace "heavy cream" and also "cream" if a step only says that. ' +
        "The user sees the old and new lines and approves them before anything changes, so call this directly " +
        "instead of asking first.",
      _meta: { ...KITCHEN_TOOL, "home-ai/preview-tool": PREVIEW_TOOL },
      inputSchema: editSchema,
    },
    async (request) =>
      replyFromKitchen(async () => {
        const { recipe, fields, summary } = await planEdit(request);
        const requestKey = JSON.stringify(request);
        const previewed = previews.get(requestKey);
        previews.delete(requestKey);
        if (previewed !== undefined && previewed !== summary) {
          throw new KitchenError(
            "The recipe was changed by someone else before this was approved, so nothing was saved. Read it again first.",
          );
        }
        const newName = request.newName?.trim();
        const slug = request.saveAsCopy ? await mealie.copyRecipe(recipe.slug, newName!) : recipe.slug;
        await mealie.updateRecipe(slug, { ...fields, ...(newName && !request.saveAsCopy ? { name: newName } : {}) });
        return `Saved. ${summary}`;
      }),
  );
}

/**
 * @throws KitchenError if a copy has no name, or another recipe already has the new name
 */
async function checkNewName(mealie: Mealie, recipe: Recipe, { newName, saveAsCopy }: EditRequest): Promise<void> {
  const wanted = newName?.trim().toLowerCase();
  if (!wanted) {
    if (saveAsCopy) throw new KitchenError("A copy needs a newName.");
    return;
  }
  const isTaken = (await mealie.listRecipes()).some(
    (other) => other.name.toLowerCase() === wanted && (saveAsCopy || other.id !== recipe.id),
  );
  if (isTaken) throw new KitchenError(`Kitchen already has a recipe named "${newName}". Pick another name.`);
}
