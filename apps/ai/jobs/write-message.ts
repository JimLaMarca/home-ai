import type { Config } from "../config.ts";
import type { ToolRegistry, ToolResult } from "../harness/registry.ts";
import { ChatSession } from "../harness/session.ts";
import { JobLinks, readSite } from "./job-links.ts";
import { isSameName, type Job } from "./job.ts";
import type { RememberedPage } from "./page-changes.ts";

const MAX_MESSAGE_LENGTH = 1500;

/**
 * A finished text, and the web pages it read for it. Save those once it's sent, so the next one only has what's
 * new.
 */
export type WrittenMessage = { text: string; pages: Record<string, RememberedPage> };

/**
 * Keeps track of what a job looked up, to check the text against. The model sometimes forgets some of it, like a
 * whole to-do list.
 */
class LookupRecord {
  #tools: ToolRegistry;
  #failed = new Set<string>();
  #foundNames = new Set<string>();
  #unchecked = new Map<string, string[]>();

  constructor(tools: ToolRegistry) {
    this.#tools = tools;
  }

  add(toolName: string, { ok, found = [], unchecked = [] }: ToolResult): void {
    this.#unchecked.set(toolName, unchecked);
    for (const name of found) this.#foundNames.add(name);
    if (ok)
      this.#failed.delete(toolName); // it worked on a second try
    else this.#failed.add(toolName);
  }

  /**
   * Names of events, to-dos and alerts that were looked up but aren't in the message
   */
  findMissing(message: string): string[] {
    const simplify = (text: string) => text.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
    const simpleMessage = simplify(message);
    return [...this.#foundNames].filter((name) => !simpleMessage.includes(simplify(name)));
  }

  /**
   * What couldn't be checked, like "to-dos" or "Dani's calendar"
   */
  listProblems(): string[] {
    const labels = [...this.#failed].map((toolName) => this.#tools.getJobLabel(toolName));
    return [...labels.filter((label) => label !== undefined), ...[...this.#unchecked.values()].flat()];
  }
}

export type WriteOptions = {
  /**
   * what this job's web pages said when its last text went out
   */
  earlierPages?: Record<string, RememberedPage>;
  now?: Date;
};

/**
 * Has the model follow a job's instructions: it looks up what it needs and writes the text.
 *
 * @param tools the AI's tools, with the calendars this job may use. Jobs only get the ones that say so.
 * @throws if the model can't write it, like when Ollama isn't running
 */
export async function writeMessage(
  job: Job,
  tools: ToolRegistry,
  config: Config,
  { earlierPages = {}, now = new Date() }: WriteOptions = {},
): Promise<WrittenMessage> {
  const links = new JobLinks(job, tools, earlierPages, now);
  const jobTools = tools.limitToJobs().with(links.listTools());
  const lookups = new LookupRecord(jobTools);
  const onToolResult = (toolName: string, result: ToolResult) => lookups.add(toolName, result);

  // Nobody is there to approve anything, so tools that change something can't run in here either way.
  const session = new ChatSession(jobTools, config);
  try {
    const askModel = async (prompt: string) =>
      removeTitle(cleanMessage(await session.ask(prompt, { onToolResult })), job.name);
    let message = await askModel(buildPrompt(job, now));
    const unopened = tools.has("fetch_page") ? links.listUnopened() : [];
    if (unopened.length > 0) message = (await askModel(buildUnopenedPrompt(unopened))) || message;
    const reviewPrompt = buildReviewPrompt(job, message, lookups.findMissing(message));
    if (reviewPrompt) message = (await askModel(reviewPrompt)) || message;
    if (!message) throw new Error("The model's answer was empty.");
    // The texts come from your own number, so the first line says that home-ai wrote it.
    const text = [
      `🏠 ${job.name}`,
      shorten(links.removeUnknownLinks(message)),
      ...describeProblems([...lookups.listProblems(), ...links.listFailedSites()]),
      ...listUnread(links.listUnopened()),
    ].join("\n\n");
    return { text, pages: links.readPages };
  } finally {
    session.close();
  }
}

export function buildPrompt(job: Job, now: Date): string {
  const today = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const notes = job.nextTimeOnly.map((note) => `- ${note.text}`).join("\n");
  return `Write the text message "${job.name}". It's ${today}, ${time}. The text goes to ${job.sendTo.join(" and ")}.

The instructions for it:
${job.instructions}
${notes ? `\nThis time, also include:\n${notes}\n` : ""}
How to write it:
- First look up everything you need with your tools. Never write an event, a to-do, a forecast or something from a web page that a tool didn't give you.
- Follow the instructions for what to include and in what order. Don't add anything else, like greetings or advice.
- When the instructions are about one person or one thing, use the "search" input of the calendar and the to-dos, and write only what that finds.
- Copy events, conflicts, to-dos and alerts line by line, exactly as the tool gives them, with every day and time. Don't merge, split or skip lines.
- For the weather, give the summary only, unless the instructions ask for more, like each day or the hours.
- Something that's only a reminder or a piece of news doesn't need a tool. Just pass it on, so "remind me to call Mom" becomes "Reminder: call Mom".
- When the instructions have a web address to check, always open it with fetch_page first. You can't know what's on a page without opening it. Say what they ask about in your own words, in a few short lines.
- If fetch_page says there's nothing new on a page, say that in one short line, unless the instructions ask for the whole page.
- When there are several parts, start each one with a label on its own line that says what's in it, like "To-dos:", and put a blank line between them. Leave out parts that have nothing in them.
- If a lookup fails, leave that part out. The user is told about it separately.
- Plain text only: no Markdown and no asterisks. No links, unless the instructions ask for them. Then copy the full address. Keep it under 1200 characters.
- Answer with the message itself and nothing else.`;
}

/**
 * Asks the model to really read the pages it skipped. The link can also be there just to pass on, like in
 * "remind me to pay at example.com".
 */
export function buildUnopenedPrompt(addresses: string[]): string {
  return `You didn't open ${addresses.join(" or ")}, so you don't know what's there, and anything you wrote about it is made up. Open it now with fetch_page, then write the whole message again from what the page really says. Only if the instructions just want the address passed on, without checking the page, keep the message as it was.`;
}

/**
 * Asks the model to look at its message again, when it may have forgotten something or it's too long.
 * Only the model can tell whether something was left out on purpose, like when a job is about one person.
 *
 * @returns "" if there's nothing to look at
 */
export function buildReviewPrompt(job: Job, message: string, missingNames: string[]): string {
  const problems = [
    ...(missingNames.length > 0
      ? [
          `You looked these up, but they aren't in the message:\n${missingNames.map((name) => `- ${name}`).join("\n")}\nAdd the ones that the instructions ask for, like when they want the whole calendar. If the instructions are only about one person or one thing, leave out everything that isn't about that.`,
        ]
      : []),
    ...(message.length > MAX_MESSAGE_LENGTH ? ["The message is too long for a text. Make it shorter."] : []),
  ];
  if (problems.length === 0) return "";
  return `Check your message before it goes out. These were the instructions:\n${job.instructions}\n\n${problems.join("\n\n")}\n\nAnswer with the whole final message and nothing else.`;
}

/**
 * Says what couldn't be checked, so a missing part never looks like a quiet week.
 */
function describeProblems(problems: string[]): string[] {
  return problems.length > 0 ? [`(Couldn't check: ${[...new Set(problems)].join(", ")})`] : [];
}

/**
 * Says which pages it never opened, so nobody takes what the text says about them as fact.
 */
function listUnread(addresses: string[]): string[] {
  return addresses.length > 0 ? [`(Didn't open: ${[...new Set(addresses.map(readSite))].join(", ")})`] : [];
}

/**
 * Texts don't show Markdown, so this takes out what the model adds anyway.
 */
export function cleanMessage(text: string): string {
  return text
    .replace(/\*\*|__|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\*\s/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The model sometimes starts with the job's name, which is already on the first line.
 */
export function removeTitle(message: string, jobName: string): string {
  const [firstLine = "", ...otherLines] = message.split("\n");
  return isSameName(firstLine.replace("🏠", "").replace(/:\s*$/, ""), jobName) ? otherLines.join("\n").trim() : message;
}

function shorten(text: string): string {
  return text.length <= MAX_MESSAGE_LENGTH ? text : `${text.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
}
