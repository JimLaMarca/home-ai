import { z } from "zod";
import { defineTool, type ToolDefinition } from "../harness/define-tool.ts";
import { FAMILY_HUB_TOOL, FamilyHubError, MAX_TODO_LENGTH, type FamilyHub, type Todo } from "./shared/family-hub.ts";

/**
 * Most to-dos one call can add or check off, so a confused model can't flood or empty the list.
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
 * The tools for the shared to-do list in Family Hub: read it, add to it, and check things off. That list
 * doesn't keep track of whose a to-do is, so the name goes in front: "Jim: Wash the car".
 */
export function createFamilyTodoTools(familyHub: FamilyHub): ToolDefinition[] {
  return [
    defineTool({
      ...FAMILY_HUB_TOOL,
      haiku: "todos",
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
      haiku: "todos",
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
    defineTool({
      ...FAMILY_HUB_TOOL,
      haiku: "todos",
      name: "check_off_family_todos",
      title: "Check this off the family to-do list?",
      description:
        'Check off, clear or remove to-dos from the family\'s list in Family Hub, such as "I washed the car" or ' +
        '"clear my to-dos". Read the list with read_family_todos first, then call this right away. Don\'t ask "should ' +
        'I clear these?", because the user sees the exact list and approves it first. "I" and "my" mean the ones with ' +
        "the user's own name in front, even if someone else has the same to-do. Copy each one exactly as the list shows " +
        "it. Groceries are checked off the grocery list instead.",
      changesThings: true,
      input: {
        todos: z
          .array(z.string())
          .min(1)
          .max(MAX_TODOS_PER_CALL)
          .describe('The to-dos to check off, exactly as the list shows them, like "Jim: Wash the car"'),
      },
      async preview({ todos }) {
        const { found } = await findOnList(familyHub, todos);
        return found.map(({ title }) => `- ${title}`).join("\n");
      },
      async run({ todos }) {
        const { found, missing } = await findOnList(familyHub, todos);
        await checkOffEach(familyHub, found);
        const notFound = missing.length > 0 ? `\nNot on the list: ${missing.join("; ")}` : "";
        return `Checked off: ${joinTitles(found)}${notFound}`;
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
 * Looks up to-dos by their full title. A title without its name in front doesn't count, since "Wash the car"
 * could be anyone's. If the same to-do is on the list twice, it finds both.
 *
 * @throws FamilyHubError if none of them are on the list. It says what is, so the model can try again.
 */
async function findOnList(familyHub: FamilyHub, titles: string[]): Promise<{ found: Todo[]; missing: string[] }> {
  const onList = await familyHub.listTodos();
  const wanted = new Set(titles.map(normalizeTitle));
  const found = onList.filter(({ title }) => wanted.has(normalizeTitle(title)));
  const foundTitles = new Set(found.map(({ title }) => normalizeTitle(title)));
  const missing = titles.filter((title) => !foundTitles.has(normalizeTitle(title)));
  if (found.length === 0) {
    const whatIsThere = onList.length > 0 ? `The list has: ${joinTitles(onList)}` : "The list is empty.";
    throw new FamilyHubError(`Not on the to-do list: ${missing.join("; ")}. ${whatIsThere}`);
  }
  return { found, missing };
}

/**
 * Checks off to-dos one by one. If one fails, the error also says which ones are already done.
 */
async function checkOffEach(familyHub: FamilyHub, todos: Todo[]): Promise<void> {
  for (const [index, todo] of todos.entries()) {
    try {
      await familyHub.completeTodo(todo.id);
    } catch (error) {
      if (index === 0) throw error;
      throw new FamilyHubError(
        `Checked off: ${joinTitles(todos.slice(0, index))}\n` +
          `Not checked off: ${joinTitles(todos.slice(index))}. ${(error as Error).message}`,
      );
    }
  }
}

/**
 * Makes titles easy to compare. Drops what read_family_todos puts around them, like "- " and " (later)", and the
 * "everyone:" the model may put in front of a to-do without a name.
 */
function normalizeTitle(title: string): string {
  return title
    .trim()
    .replace(/^- /, "")
    .replace(/^everyone: /i, "")
    .replace(/ \((soon|later)\)$/, "")
    .toLowerCase();
}

function joinTitles(todos: Todo[]): string {
  return todos.map(({ title }) => title).join("; ");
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
