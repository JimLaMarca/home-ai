// Jobs are kept in two files, because two programs use them. The tool server changes the jobs when
// you ask the AI to, and the web server writes down what it has sent. With a file each, sending a text
// can't undo a change. (The Jobs tab changes jobs.json from the web server too, but only when you save.)

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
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
 * Saves a file in one step, so a crash halfway can't leave half a file.
 */
function saveJson(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const unfinishedFile = `${file}.${process.pid}.tmp`;
  writeFileSync(unfinishedFile, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  renameSync(unfinishedFile, file);
}

/**
 * The jobs themselves, in jobs.json.
 */
export class JobStore {
  #file: string;

  constructor(folder: string) {
    this.#file = path.join(folder, "jobs.json");
  }

  list(): Job[] {
    if (!existsSync(this.#file)) return [];
    return z.array(jobSchema).parse(JSON.parse(readFileSync(this.#file, "utf8")));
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
    this.#saveAll(jobs);
  }

  remove(name: string): void {
    this.#saveAll(this.list().filter((job) => !isSameName(job.name, name)));
  }

  #saveAll(jobs: Job[]): void {
    saveJson(this.#file, jobs);
  }
}

/**
 * What has been sent, in jobs-progress.json. Only the scheduler changes it.
 */
export class ProgressStore {
  #file: string;

  constructor(folder: string) {
    this.#file = path.join(folder, "jobs-progress.json");
  }

  get(jobName: string): JobProgress | undefined {
    return this.#readAll()[jobName.toLowerCase()];
  }

  save(jobName: string, progress: JobProgress): void {
    saveJson(this.#file, { ...this.#readAll(), [jobName.toLowerCase()]: progress });
  }

  #readAll(): Record<string, JobProgress> {
    if (!existsSync(this.#file)) return {};
    return progressSchema.parse(JSON.parse(readFileSync(this.#file, "utf8")));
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
  #file: string;

  constructor(folder: string) {
    this.#file = path.join(folder, "jobs-pages.json");
  }

  /**
   * @returns the job's pages by address
   */
  get(jobName: string, now = new Date()): Record<string, RememberedPage> {
    return keepRecent(this.#readAll()[jobName.toLowerCase()] ?? {}, now);
  }

  /**
   * Remembers what a job read. Its other pages are forgotten.
   */
  save(jobName: string, pages: Record<string, RememberedPage>): void {
    saveJson(this.#file, { ...this.#readAll(), [jobName.toLowerCase()]: pages });
  }

  /**
   * Deletes pages that are too old, and those of jobs that are gone.
   */
  cleanUp(currentJobNames: string[], now: Date): void {
    const saved = this.#readAll();
    const currentKeys = new Set(currentJobNames.map((name) => name.toLowerCase()));
    const kept = Object.entries(saved)
      .map(([key, pages]) => [key, currentKeys.has(key) ? keepRecent(pages, now) : {}] as const)
      .filter(([, pages]) => Object.keys(pages).length > 0);
    const countPages = (jobs: Record<string, RememberedPage>[]) =>
      jobs.reduce((total, pages) => total + Object.keys(pages).length, 0);
    if (countPages(Object.values(saved)) === countPages(kept.map(([, pages]) => pages))) return;
    if (kept.length === 0) rmSync(this.#file, { force: true });
    else saveJson(this.#file, Object.fromEntries(kept));
  }

  #readAll(): Record<string, Record<string, RememberedPage>> {
    if (!existsSync(this.#file)) return {};
    return pagesSchema.parse(JSON.parse(readFileSync(this.#file, "utf8")));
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
