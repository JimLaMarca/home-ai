import { describeError } from "../harness/logger.ts";
import { dropUsedNotes, type JobStore, type PageStore, type ProgressStore } from "./job-files.ts";
import type { Job } from "./job.ts";
import { findPerson, type ListPeople, type Person } from "./people.ts";
import { findDueTime, MAX_TRIES } from "./schedule.ts";
import type { SendText } from "./send-text.ts";
import type { WrittenMessage } from "./write-message.ts";

const CHECK_EVERY_MS = 20_000;

export type SchedulerOptions = {
  jobs: JobStore;
  progress: ProgressStore;
  pages: PageStore;
  listPeople: ListPeople;
  /**
   * Writes the text for a job
   */
  write: (job: Job) => Promise<WrittenMessage>;
  sendText: SendText;
  /**
   * The current time (tests pass their own)
   */
  getNow?: () => Date;
};

/**
 * Checks for jobs that are due, and sends them one at a time.
 */
export class Scheduler {
  #options: SchedulerOptions;
  #getNow: () => Date;
  #timer: NodeJS.Timeout | undefined;
  #isChecking = false;

  constructor(options: SchedulerOptions) {
    this.#options = options;
    this.#getNow = options.getNow ?? (() => new Date());
  }

  start(): void {
    this.#timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
  }

  /**
   * Whether it's writing or sending a message right now.
   */
  get isBusy(): boolean {
    return this.#isChecking;
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /**
   * Sends everything that's due. A job that fails doesn't stop the others.
   */
  async check(): Promise<void> {
    if (this.#isChecking) return; // the model can take longer than the time between checks
    this.#isChecking = true;
    try {
      const people = await this.#options.listPeople();
      if (people.length === 0) return; // nobody to text
      const jobs = this.#options.jobs.list();
      this.#options.pages.cleanUp(
        jobs.map((job) => job.name),
        this.#getNow(),
      );
      for (const job of jobs) {
        const dueTime = findDueTime(job, this.#options.progress.get(job.name), this.#getNow());
        if (dueTime !== null) await this.#run(job, dueTime, people);
      }
    } catch (error) {
      console.error(`[jobs] ${describeError(error)}`);
    } finally {
      this.#isChecking = false;
    }
  }

  /**
   * Writes a job's message and texts everyone who hasn't gotten it yet. Every step is saved right
   * away, so a restart halfway never sends it to someone twice.
   */
  async #run(job: Job, sendTime: number, people: Person[]): Promise<void> {
    const { progress, pages, write, sendText } = this.#options;
    const earlier = progress.get(job.name);
    const startedAt = this.#getNow().getTime();
    const isRetry = earlier?.sendTime === sendTime;
    const current = {
      sendTime,
      sentTo: isRetry ? earlier.sentTo : [],
      tries: isRetry ? earlier.tries + 1 : 1,
      lastTryAt: startedAt,
      notesUsedUntil: earlier?.notesUsedUntil ?? 0,
    };
    progress.save(job.name, current);

    let message = "";
    let readPages: WrittenMessage["pages"] = {};
    try {
      ({ text: message, pages: readPages } = await write(dropUsedNotes(job, earlier)));
    } catch (error) {
      console.error(
        `[jobs] ${job.name}: couldn't write it (try ${current.tries} of ${MAX_TRIES}). ${describeError(error)}`,
      );
      if (current.tries < MAX_TRIES) return;
    }
    const isWritten = message !== "";
    // A missing text could look like a quiet week, so after the last try it says that something's wrong.
    if (!isWritten)
      message = `🏠 ${job.name}\n\nThe AI couldn't write this one. The reason is in the terminal where home-ai runs.`;
    for (const name of job.sendTo.filter((person) => !current.sentTo.includes(person))) {
      const person = findPerson(people, name);
      if (!person) {
        console.error(`[jobs] ${job.name}: ${name} has no phone number on the People page`);
        continue;
      }
      try {
        // Saved before sending: if home-ai stops at just the wrong moment, a missed text beats a double one.
        progress.save(job.name, { ...current, sentTo: [...current.sentTo, name] });
        await sendText(person.address, message);
        current.sentTo = [...current.sentTo, name];
        console.log(`[jobs] ${job.name}: sent to ${name}`);
      } catch (error) {
        console.error(`[jobs] ${job.name}: couldn't text ${name}. ${describeError(error)}`);
      }
      progress.save(job.name, current);
    }
    if (isWritten && current.sentTo.length > 0) progress.save(job.name, { ...current, notesUsedUntil: startedAt });

    // If someone still has to get it on the next try, that text needs the same news.
    const isDone =
      job.sendTo.every((name) => current.sentTo.includes(name)) ||
      (current.sentTo.length > 0 && current.tries >= MAX_TRIES);
    if (isWritten && isDone && Object.keys(readPages).length > 0) pages.save(job.name, readPages);
  }
}
