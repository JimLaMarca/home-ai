// Runs on its own thread, so a page that takes forever to read can be stopped (see fetch-page.ts).

import { parentPort, workerData } from "node:worker_threads";
import { buildPageReport } from "./page-report.ts";

const { finalUrl, html, maxCharacters } = workerData as { finalUrl: string; html: string; maxCharacters: number };
parentPort!.postMessage(await buildPageReport(finalUrl, html, maxCharacters));
