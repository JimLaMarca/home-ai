import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { FAMILY_HUB_TOOL, FamilyHubError, MAX_TODO_LENGTH, type FamilyHub } from "./shared/family-hub.ts";

/**
 * Most to-dos one call can add, so a confused model can't flood the list.
 */
const MAX_TODOS_PER_CALL = 20;

/**
 * What the model sends when a to-do is for the whole family.
 */
const EVERYONE = "everyone";

const todosSchema = {
  todos: z
    .array(
      z.object({
        person: z
          .string()
          .describe(`First name of whose to-do it is, like "Dani". Use "${EVERYONE}" if it's for the whole family`),
        task: z.string().describe('What to do, without the person\'s name, like "Pay the electric bill"'),
      }),
    )
    .min(1)
    .max(MAX_TODOS_PER_CALL),
};
type RequestedTodo = { person: string; task: string };

/**
 * read_family_todos and add_family_todos: the shared to-do list in Family Hub. That list doesn't keep
 * track of whose a to-do is, so the name goes in front: "Jim: Wash the car".
 */
export function createFamilyTodoTools(familyHub: FamilyHub): ToolDefinition[] {
  return [
    defineTool({
      ...FAMILY_HUB_TOOL,
      name: "read_family_todos",
      description:
        "Read the family's to-do list in Family Hub: what still has to be done, with whose it is in front. No name means it's for everyone.",
      changesThings: false,
      jobLabel: "to-dos",
      input: {
        search: z
          .string()
          .default("")
          .describe('Only the ones with this word in them, like "Dani". Leave it out for everything'),
      },
      async run({ search }) {
        const wanted = search.trim().toLowerCase();
        const todos = (await familyHub.listTodos()).filter(({ title }) => title.toLowerCase().includes(wanted));
        if (todos.length === 0) return `There's nothing on the to-do list${wanted && ` with "${wanted}"`}.`;
        return {
          text: todos.map(({ title, when }) => `- ${title}${when === "now" ? "" : ` (${when})`}`).join("\n"),
          found: todos.map(({ title }) => removePersonName(title)),
        };
      },
    }),
    defineTool({
      ...FAMILY_HUB_TOOL,
      name: "add_family_todos",
      title: "Add this to the family to-do list?",
      description:
        "Add to-dos to the family's list in Family Hub, for the user or anyone in the family, such as \"add wash the " +
        "car to my to-dos\". Groceries go on the grocery list instead. The user sees exactly what you're adding and " +
        "approves it first, so call this directly instead of asking. If you can't tell whose it is, ask.",
      changesThings: true,
      input: todosSchema,
      async preview({ todos }) {
        const { newTitles } = await compareWithList(familyHub, todos);
        return newTitles.map((title) => `+ ${title}`).join("\n");
      },
      async run({ todos }) {
        const { newTitles, alreadyThere } = await compareWithList(familyHub, todos);
        for (const title of newTitles) await familyHub.addTodo(title);
        const skipped = alreadyThere.length > 0 ? `\nAlready on the list, so skipped: ${alreadyThere.join("; ")}` : "";
        return `Added: ${newTitles.join("; ")}${skipped}`;
      },
    }),
  ];
}

/**
 * Takes the name off a to-do like "Jim: Wash the car", since a text may put it somewhere else.
 */
function removePersonName(title: string): string {
  return title.replace(/^[^:]{1,20}:\s*/, "");
}

/**
 * Splits the requested to-dos into new ones and ones already on the list.
 *
 * @throws FamilyHubError if there's nothing new to add
 */
async function compareWithList(
  familyHub: FamilyHub,
  todos: RequestedTodo[],
): Promise<{ newTitles: string[]; alreadyThere: string[] }> {
  const seen = new Set((await familyHub.listTodos()).map(({ title }) => title.toLowerCase()));
  const newTitles: string[] = [];
  const alreadyThere: string[] = [];
  for (const title of todos.map(buildTitle)) {
    if (seen.has(title.toLowerCase())) alreadyThere.push(title);
    else newTitles.push(title);
    seen.add(title.toLowerCase());
  }
  if (newTitles.length === 0)
    throw new FamilyHubError(`Already on the list, so there's nothing to add: ${alreadyThere.join("; ")}`);
  return { newTitles, alreadyThere };
}

/**
 * Writes a to-do the way the list shows it, like "Jim: Wash the car".
 *
 * @throws FamilyHubError if it's empty, too long, or spans several lines
 */
export function buildTitle({ person, task }: RequestedTodo): string {
  const name = capitalize(person.trim());
  const text = capitalize(task.trim());
  if (!name || !text) throw new FamilyHubError("Every to-do needs a person and a task.");
  const title = name.toLowerCase() === EVERYONE ? text : `${name}: ${text}`;
  if (title.length > MAX_TODO_LENGTH || /[\r\n]/.test(title)) {
    throw new FamilyHubError(`"${title.slice(0, 40)}…" is too long. Keep each to-do to one short line.`);
  }
  return title;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
