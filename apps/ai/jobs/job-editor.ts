import { ToolError } from "../shared/tool-error.ts";
import { z } from "zod";
import { dropUsedNotes, JobStore, ProgressStore } from "./job-files.ts";
import { dateSchema, describeJob, isSameName, timeSchema, WEEKDAYS, type Job, type JobDetails } from "./job.ts";
import { findPerson, type ListPeople } from "./people.ts";
import { findNextTime } from "./schedule.ts";

const MAX_JOBS = 20;
export const instructionsSchema = z.string().trim().min(1).max(3000);
export const noteSchema = z.string().trim().min(1).max(300);
export const jobNameSchema = z.string().trim().min(1).max(60);

/**
 * A job problem in plain words, for the user or for the model to pass on.
 */
export class JobError extends ToolError {}

export type AddInput = {
  name: string;
  days?: Job["days"];
  date?: string;
  time: string;
  instructions: string;
  send_to: string[];
};
export type ChangeInput = {
  job: string;
  instructions?: string;
  add_next_time_only?: string[];
  remove_next_time_only?: string[];
  days?: Job["days"];
  date?: string;
  time?: string;
  send_to?: string[];
  new_name?: string;
};

/**
 * What the Jobs tab sends when you save a job.
 */
export const jobFormSchema = z.object({
  name: jobNameSchema,
  days: z.array(z.enum(WEEKDAYS)),
  date: dateSchema.nullable(),
  time: timeSchema,
  instructions: instructionsSchema,
  nextTimeOnly: z.array(noteSchema).max(20),
  sendTo: z.array(z.string()).min(1),
});
export type JobForm = z.infer<typeof jobFormSchema>;

export type JobEditorOptions = {
  /**
   * The folder with jobs.json
   */
  folder: string;
  /**
   * Finds the people jobs may text
   */
  listPeople: ListPeople;
};

/**
 * Makes changes to the saved jobs, and checks them first. The AI's job tools and the Jobs tab both use this,
 * so they follow the same rules.
 */
export class JobEditor {
  #jobs: JobStore;
  #progress: ProgressStore;
  #listPeople: ListPeople;

  constructor({ folder, listPeople }: JobEditorOptions) {
    this.#jobs = new JobStore(folder);
    this.#progress = new ProgressStore(folder);
    this.#listPeople = listPeople;
  }

  list(): string {
    const jobs = this.#jobs.list().map((job) => this.#withoutUsedNotes(job));
    if (jobs.length === 0) return "There are no jobs.";
    return jobs.map((job) => describeJob(job).join("\n")).join("\n\n");
  }

  /**
   * @throws JobError if there's no such job
   */
  get(name: string): Job {
    const job = this.#jobs.find(name);
    if (job) return this.#withoutUsedNotes(job);
    const names = this.#jobs.list().map((other) => `"${other.name}"`);
    throw new JobError(
      `There's no job called "${name}". ${names.length > 0 ? `The jobs are: ${names.join(", ")}.` : "There are no jobs yet."}`,
    );
  }

  /**
   * @throws JobError if it can't be added like this
   */
  async buildNew(input: AddInput): Promise<Job> {
    if (this.#jobs.list().length >= MAX_JOBS)
      throw new JobError(`There are already ${MAX_JOBS} jobs. Delete one first.`);
    this.#checkNameIsFree(input.name);
    const job: Job = {
      name: input.name,
      ...pickSchedule(input),
      time: input.time,
      instructions: input.instructions,
      nextTimeOnly: [],
      sendTo: await this.#findPeople(input.send_to),
      scheduledAt: Date.now(),
    };
    checkSchedule(job);
    return job;
  }

  async add(input: AddInput): Promise<string> {
    const job = await this.buildNew(input);
    this.#jobs.save(job);
    return `Added:\n${describeJob(job).join("\n")}`;
  }

  /**
   * Shows only the lines that change, for the approval card.
   *
   * @returns those lines, and the whole job as it would be
   */
  async describeChange(input: ChangeInput): Promise<{ summary: string; job: Job }> {
    const job = await this.#buildChanged(input);
    const before = describeJob(this.get(input.job));
    const after = describeJob(job);
    const removed = before.filter((line) => !after.includes(line)).map((line) => `- ${line}`);
    const added = after.filter((line) => !before.includes(line)).map((line) => `+ ${line}`);
    // Moving lines around doesn't add or remove any, so then the whole new version is shown.
    const summary =
      removed.length + added.length > 0 ? [...removed, ...added].join("\n") : `The new order:\n${after.join("\n")}`;
    return { summary, job };
  }

  async change(input: ChangeInput): Promise<string> {
    const job = await this.#buildChanged(input);
    this.#jobs.save(job, input.job);
    return `Changed. "${job.name}" is now:\n${describeJob(job).join("\n")}`;
  }

  /**
   * Saves a job from the Jobs tab, where the whole job is filled in at once.
   *
   * @param replacedName the job being edited, or null for a new one
   */
  async saveForm(form: JobForm, replacedName: string | null): Promise<void> {
    const input = { ...form, date: form.date ?? undefined, send_to: form.sendTo };
    if (replacedName === null) {
      const now = Date.now();
      const job = await this.buildNew(input);
      this.#jobs.save({ ...job, nextTimeOnly: form.nextTimeOnly.map((text) => ({ text, addedAt: now })) });
      return;
    }
    const job = this.get(replacedName);
    if (!isSameName(form.name, job.name)) this.#checkNameIsFree(form.name);
    const { days: _days, date: _date, ...unscheduledJob } = job;
    const changed: Job = {
      ...unscheduledJob,
      ...pickSchedule(input),
      name: form.name,
      time: form.time,
      instructions: form.instructions,
      sendTo: await this.#findPeople(form.sendTo),
      nextTimeOnly: form.nextTimeOnly.map(
        (text) => job.nextTimeOnly.find((note) => note.text === text) ?? { text, addedAt: Date.now() },
      ),
    };
    this.#jobs.save(finishChange(job, changed), job.name);
  }

  /**
   * Every job, with when it last went out and when it will next.
   */
  async listDetails(now = new Date()): Promise<JobDetails[]> {
    const people = await this.#listPeople();
    return this.#jobs.list().map((job) => {
      const { name, days, date, time, instructions, nextTimeOnly, sendTo } = this.#withoutUsedNotes(job);
      const progress = this.#progress.get(job.name);
      return {
        ...{ name, days, time, instructions },
        sendTo: sendTo.map((person) => findPerson(people, person)?.name ?? person),
        date: date ?? null,
        nextTimeOnly: nextTimeOnly.map((note) => note.text),
        lastSentAt: progress?.notesUsedUntil || null,
        nextSendAt: findNextTime(job, now),
      };
    });
  }

  /**
   * The names of the people jobs may text. Never their numbers.
   */
  async listPeopleNames(): Promise<string[]> {
    return (await this.#listPeople()).map((person) => person.name);
  }

  remove(name: string): string {
    const job = this.get(name);
    this.#jobs.remove(job.name);
    return `Deleted "${job.name}". It won't go out anymore.`;
  }

  async sendNow(name: string): Promise<string> {
    const job = this.get(name);
    await this.#findPeople(job.sendTo);
    this.#jobs.save({ ...job, sendNowAt: Date.now() });
    return `"${job.name}" will arrive in the next minute or two. If it doesn't, the reason is in the terminal where home-ai runs.`;
  }

  /**
   * @throws JobError if nothing would change, or the change doesn't make sense
   */
  async #buildChanged(input: ChangeInput): Promise<Job> {
    const job = this.get(input.job);
    if (input.new_name && !isSameName(input.new_name, job.name)) this.#checkNameIsFree(input.new_name);
    const isRemoved = (text: string) =>
      (input.remove_next_time_only ?? []).some((removed) => isSameName(removed, text));
    for (const removed of input.remove_next_time_only ?? []) {
      if (job.nextTimeOnly.some((note) => isSameName(note.text, removed))) continue;
      throw new JobError(`"${removed}" isn't a "next time only" note. The job is:\n${describeJob(job).join("\n")}`);
    }
    const now = Date.now();
    const { days, date, ...unscheduledJob } = job;
    const changed: Job = {
      ...unscheduledJob,
      ...(input.days?.length || input.date ? pickSchedule(input) : { days, ...(date ? { date } : {}) }),
      name: input.new_name ?? job.name,
      time: input.time ?? job.time,
      instructions: input.instructions ?? job.instructions,
      nextTimeOnly: [
        ...job.nextTimeOnly.filter((note) => !isRemoved(note.text)),
        ...(input.add_next_time_only ?? []).map((text) => ({ text, addedAt: now })),
      ],
      sendTo: input.send_to ? await this.#findPeople(input.send_to) : job.sendTo,
    };
    const before = describeJob(job).join("\n");
    if (describeJob(changed).join("\n") === before)
      throw new JobError(`Nothing would change. "${job.name}" is already:\n${before}`);
    return finishChange(job, changed);
  }

  #withoutUsedNotes(job: Job): Job {
    return dropUsedNotes(job, this.#progress.get(job.name));
  }

  #checkNameIsFree(name: string): void {
    if (this.#jobs.find(name))
      throw new JobError(`There's already a job called "${name}". Change that one, or pick another name.`);
  }

  /**
   * @returns the names the way they're spelled in the list
   * @throws JobError if someone isn't in it
   */
  async #findPeople(names: string[]): Promise<string[]> {
    const people = await this.#listPeople();
    if (people.length === 0)
      throw new JobError("Nobody is set up to get texts. An admin has to add a phone number on the People page first.");
    const found = names.map((name) => {
      const known = findPerson(people, name);
      if (known) return known.name;
      throw new JobError(
        `${name} isn't set up to get texts. Only ${people.map((person) => person.name).join(", ")} can. An admin can add a phone number on the People page.`,
      );
    });
    return [...new Set(found)];
  }
}

function sortDays(days: Job["days"]): Job["days"] {
  return WEEKDAYS.filter((day) => days.includes(day));
}

/**
 * A job goes out either every week on certain days, or once on a date.
 *
 * @throws JobError if it's both or neither
 */
function pickSchedule({ days = [], date }: { days?: Job["days"]; date?: string }): Pick<Job, "days" | "date"> {
  if (days.length > 0 && date) throw new JobError("Pick either days of the week or one date, not both.");
  if (days.length === 0 && !date) throw new JobError("Pick at least one day, or a date.");
  return date ? { days: [], date } : { days: sortDays(days) };
}

/**
 * @throws JobError if it's a one-time text for a moment that has passed
 */
function checkSchedule(job: Job): void {
  if (job.date && findNextTime(job, new Date()) === null) throw new JobError("That date and time have already passed.");
}

/**
 * The last checks on a changed job, before it's saved.
 *
 * @throws JobError if it was moved to a moment that has passed
 */
function finishChange(before: Job, after: Job): Job {
  const getTiming = ({ days, date, time }: Job) => JSON.stringify([days, date, time]);
  const isMoved = getTiming(before) !== getTiming(after);
  if (isMoved) checkSchedule(after);
  const isSentElsewhere = before.name !== after.name || before.sendTo.join() !== after.sendTo.join();
  if (!isMoved && !isSentElsewhere) return after;
  // Today's text may already be out. Counting from now keeps this change from sending it again.
  const { sendNowAt: _canceled, ...rest } = after;
  return { ...rest, scheduledAt: Date.now() };
}
