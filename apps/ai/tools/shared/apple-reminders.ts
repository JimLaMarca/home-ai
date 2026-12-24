import { execFile } from "node:child_process";
import { ToolError } from "../../shared/tool-error.ts";

// Apple Reminders, through reminders-cli. This is plumbing, never a tool: the model can't call
// it. Tools like grocery-list wrap it with their own rules, and this file adds one more that no
// tool can skip: only lists on the allowlist (HOME_AI_REMINDERS_LISTS) can be read or changed.
// macOS's own permission covers every list, so this check is what keeps home-ai to the ones
// you chose. There's deliberately no delete.

const COMMAND_TIMEOUT_MS = 15_000;

/**
 * One reminder, as reminders-cli's JSON output gives it (only the fields we use).
 */
export type Reminder = { externalId: string; title: string; isCompleted: boolean };

/**
 * Runs reminders-cli with the given arguments and returns what it printed. Swappable so tests
 * never touch the real Reminders.
 */
export type RunReminders = (args: string[]) => Promise<string>;

/**
 * A failure with a message that's fine to pass on to the model.
 */
export class RemindersError extends ToolError {}

/**
 * The lists home-ai may touch, from HOME_AI_REMINDERS_LISTS ("Groceries, Hardware store").
 *
 * @returns the list names, trimmed, with blanks dropped
 */
export function parseAllowedLists(setting: string | undefined): string[] {
  return (setting ?? "")
    .split(",")
    .map((listName) => listName.trim())
    .filter(Boolean);
}

/**
 * Runs the real reminders-cli. No shell is involved, so reminder text can't run commands.
 *
 * @throws RemindersError with a message the model can pass on
 */
export const runRemindersCli: RunReminders = (args) =>
  new Promise((resolve, reject) => {
    execFile("reminders", args, { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const output = `${stderr}\n${stdout}`;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new RemindersError("reminders-cli isn't installed on the computer running home-ai."));
      } else if (/grant reminders access/i.test(output)) {
        reject(
          new RemindersError(
            "home-ai isn't allowed to use Reminders yet. The user needs to allow it in System Settings → Privacy & Security → Reminders.",
          ),
        );
      } else if (/no reminders list matching/i.test(output)) {
        reject(new RemindersError(`There's no Reminders list called "${args[1]}".`));
      } else {
        reject(new RemindersError(`Reminders didn't work: ${output.trim().split("\n")[0] || error.message}`));
      }
    });
  });

/**
 * Read, add and complete reminders, on allowed lists only.
 */
export class AppleReminders {
  #allowedLists: Set<string>;
  #runReminders: RunReminders;

  /**
   * @param allowedLists the only lists this will touch (exact names)
   * @param runReminders how to run reminders-cli (tests pass a fake)
   */
  constructor(allowedLists: string[], runReminders: RunReminders = runRemindersCli) {
    this.#allowedLists = new Set(allowedLists);
    this.#runReminders = runReminders;
  }

  /**
   * The reminders on a list.
   *
   * @param includeDone also return completed reminders
   * @throws RemindersError if the list isn't allowed or Reminders fails
   */
  async readList(listName: string, includeDone: boolean): Promise<Reminder[]> {
    this.#checkAllowed(listName);
    const output = await this.#runReminders([
      "show",
      listName,
      "--format",
      "json",
      ...(includeDone ? ["--include-completed"] : []),
    ]);
    try {
      return (JSON.parse(output) as Reminder[]).filter((reminder) => typeof reminder.title === "string");
    } catch {
      throw new RemindersError("Couldn't understand what Reminders sent back.");
    }
  }

  /**
   * Adds one reminder to a list.
   *
   * @throws RemindersError if the list isn't allowed, the title isn't one line, or Reminders fails
   */
  async addReminder(listName: string, title: string): Promise<void> {
    this.#checkAllowed(listName);
    // One line, and not starting with "-" so reminders-cli can't read it as an option.
    if (!title.trim() || /[\r\n]/.test(title) || title.trimStart().startsWith("-")) {
      throw new RemindersError(`"${title.slice(0, 40)}" can't be added as a reminder.`);
    }
    await this.#runReminders(["add", listName, title.trim()]);
  }

  /**
   * Marks one reminder done, by its ID (so a list that changed meanwhile can't shift it).
   *
   * @throws RemindersError if the list isn't allowed, the ID looks wrong, or Reminders fails
   */
  async completeReminder(listName: string, externalId: string): Promise<void> {
    this.#checkAllowed(listName);
    // Reminders IDs are letters, digits and dashes. Anything else (like a bare number, which
    // reminders-cli would treat as a position on the list) is refused.
    if (!/^[A-Za-z0-9-]*[A-Za-z-][A-Za-z0-9-]*$/.test(externalId))
      throw new RemindersError("That isn't a reminder ID.");
    await this.#runReminders(["complete", listName, externalId]);
  }

  /**
   * @throws RemindersError unless the list is on the allowlist
   */
  #checkAllowed(listName: string): void {
    if (!this.#allowedLists.has(listName))
      throw new RemindersError(`home-ai isn't allowed to use the "${listName}" list.`);
  }
}
