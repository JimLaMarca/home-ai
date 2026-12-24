import path from "node:path";
import { z } from "zod";
import { JsonFile } from "../../../src/files/json-file.ts";
import type { RememberedPage } from "./page-changes.ts";
import { isSameName, jobSchema, type Job } from "./job.ts";

/**
 * How far a job got with its latest message.
 */
export type JobProgress = {
  /**
   * The time it was meant to go out, in milliseconds. Tells one Monday's message from the next.
   */
  sendTime: number;
  sentTo: string[];
  tries: number;
  lastTryAt: number;
  /**
   * When it started on the last message that went out, or 0. Older "next time only" notes are used up.
   */
  notesUsedUntil: number;
};

const progressSchema = z.record(
  z.string(),
  z.object({
    sendTime: z.number(),
    sentTo: z.array(z.string()),
    tries: z.number(),
    lastTryAt: z.number(),
    notesUsedUntil: z.number(),
  }),
);

const pagesSchema = z.record(
  z.string(),
  z.record(z.string(), z.object({ readAt: z.number(), lines: z.array(z.string()) })),
);

/**
 * The jobs themselves, in jobs.json. What has been sent is in a file of its own, so sending a text can't undo a
 * change you make in the meantime.
 */
export class JobStore {
  #saved: JsonFile<Job[]>;

  constructor(folder: string) {
    this.#saved = new JsonFile(path.join(folder, "jobs.json"), z.array(jobSchema), []);
  }

  list(): Job[] {
    return this.#saved.read();
  }

  find(name: string): Job | undefined {
    return this.list().find((job) => isSameName(job.name, name));
  }

  /**
   * Adds a job, or replaces one.
   *
   * @param replacedName the job it replaces, when that one has another name
   */
  save(job: Job, replacedName = job.name): void {
    const jobs = this.list();
    const position = jobs.findIndex((other) => isSameName(other.name, replacedName));
    if (position === -1) jobs.push(job);
    else jobs[position] = job;
    this.#saved.save(jobs);
  }

  remove(name: string): void {
    this.#saved.save(this.list().filter((job) => !isSameName(job.name, name)));
  }
}

/**
 * What has been sent, in jobs-progress.json. Only the scheduler changes it.
 */
export class ProgressStore {
  #saved: JsonFile<Record<string, JobProgress>>;

  constructor(folder: string) {
    this.#saved = new JsonFile(path.join(folder, "jobs-progress.json"), progressSchema, {});
  }

  get(jobName: string): JobProgress | undefined {
    return this.#saved.read()[jobName.toLowerCase()];
  }

  save(jobName: string, progress: JobProgress): void {
    this.#saved.save({ ...this.#saved.read(), [jobName.toLowerCase()]: progress });
  }
}

/**
 * How long a page is remembered: a week, for jobs that run weekly, and a day extra for one that goes out late.
 */
const PAGE_KEEP_MS = 8 * 24 * 60 * 60 * 1000;

/**
 * The web pages each job has read, in jobs-pages.json, so the next text can stick to what's new. Only the
 * scheduler changes it: it saves pages once a text has gone out, and deletes old ones.
 */
export class PageStore {
  #saved: JsonFile<Record<string, Record<string, RememberedPage>>>;

  constructor(folder: string) {
    this.#saved = new JsonFile(path.join(folder, "jobs-pages.json"), pagesSchema, {});
  }

  /**
   * @returns the job's pages by address
   */
  get(jobName: string, now = new Date()): Record<string, RememberedPage> {
    return keepRecent(this.#saved.read()[jobName.toLowerCase()] ?? {}, now);
  }

  /**
   * Remembers what a job read. Its other pages are forgotten.
   */
  save(jobName: string, pages: Record<string, RememberedPage>): void {
    this.#saved.save({ ...this.#saved.read(), [jobName.toLowerCase()]: pages });
  }

  /**
   * Deletes pages that are too old, and those of jobs that are gone.
   */
  cleanUp(currentJobNames: string[], now: Date): void {
    const saved = this.#saved.read();
    const currentKeys = new Set(currentJobNames.map((name) => name.toLowerCase()));
    const kept = Object.entries(saved)
      .map(([key, pages]) => [key, currentKeys.has(key) ? keepRecent(pages, now) : {}] as const)
      .filter(([, pages]) => Object.keys(pages).length > 0);
    const countPages = (jobs: Record<string, RememberedPage>[]) =>
      jobs.reduce((total, pages) => total + Object.keys(pages).length, 0);
    if (countPages(Object.values(saved)) === countPages(kept.map(([, pages]) => pages))) return;
    if (kept.length === 0) this.#saved.delete();
    else this.#saved.save(Object.fromEntries(kept));
  }
}

function keepRecent(pages: Record<string, RememberedPage>, now: Date): Record<string, RememberedPage> {
  return Object.fromEntries(Object.entries(pages).filter(([, page]) => now.getTime() - page.readAt < PAGE_KEEP_MS));
}

/**
 * Leaves out the "next time only" notes that were already in a message.
 */
export function dropUsedNotes(job: Job, progress: JobProgress | undefined): Job {
  const notesUsedUntil = progress?.notesUsedUntil ?? 0;
  return { ...job, nextTimeOnly: job.nextTimeOnly.filter((note) => note.addedAt > notesUsedUntil) };
}
