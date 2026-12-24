// The shapes of the AI API's answers. Types only, since the web page imports them too.

import type { JobDetails } from "../jobs/job.ts";
import type { HaikuSwitch } from "../shared/haiku-switches.ts";

export type { JobDetails };

export type Status = {
  model: string;
  tools: string[];
  mayUseHaiku: boolean;
  /**
   * the switches that are on in your Haiku chat, or null when the home model answers
   */
  haikuCanSee: HaikuSwitch[] | null;
  runId: string | null; // your chat's ID, once you've sent a message
  busy: boolean;
};

/**
 * One line of the POST /api/chat response stream.
 */
export type ChatEvent =
  | { type: "tool_call"; name: string; args: Record<string, unknown> }
  | { type: "tool_result"; name: string; ok: boolean; declined?: boolean; error?: string }
  | {
      type: "approval_request";
      id: string;
      name: string;
      title: string;
      args: Record<string, unknown>;
      preview?: string;
      link?: string;
      /**
       * no "allow for this chat", because every single call needs its own OK
       */
      askEveryTime?: boolean;
    }
  | { type: "approval_result"; id: string; outcome: ApprovalOutcome; message?: string }
  | {
      type: "answer";
      text: string;
      /**
       * the links in it that may be clickable: ones you typed, or a tool returned
       */
      links: string[];
    }
  | { type: "info"; text: string }
  | { type: "error"; message: string; busy?: boolean };

export type ChatRequest = {
  message: string;
  /**
   * let the model reason before it answers, for this message only
   */
  thinkHarder?: boolean;
  /**
   * the page shows that this is a Haiku chat. Without it, nothing gets sent to Haiku.
   */
  haiku?: boolean;
};

/**
 * POST /api/approve: your answer to an approval_request. "change" means not like this: message says
 * what should be different, like "I already have garlic, add the rest".
 */
export type ApprovalAnswer =
  { decision: "approve" | "allow_for_chat" | "decline" } | { decision: "change"; message: string };

/**
 * How an approval ended. no_answer: you didn't answer in time, closed the page, or the run ended.
 */
export type ApprovalOutcome = "approved" | "allowed_for_chat" | "declined" | "change_requested" | "no_answer";

export type LogSummary = {
  runId: string;
  user: string | null; // who the run belongs to; null for the terminal chat and older runs
  startedAt: string | null;
  lastAt: string | null;
  questions: number;
  events: number;
  errors: number;
  ended: boolean; // the run wrote its run_end line
  canDelete: boolean; // you may delete it: it's yours (or you're an admin) and it isn't still running
};

/**
 * One line of a run log: always has ts and event, plus event-specific fields.
 */
export type LogEvent = { ts?: string; event?: string; [key: string]: unknown };

export type LogsResponse = { current: string | null; logs: LogSummary[] };
export type LogResponse = { runId: string; current: boolean; events: LogEvent[] };

/**
 * One change home-ai made after you approved it (a tool_call line with an approval), for the
 * Changes tab.
 */
export type ChangeEntry = {
  ts: string;
  user: string | null;
  runId: string;
  tool: string;
  args: Record<string, unknown>;
  approval: "approved" | "allowed_for_chat";
  result: string; // what the tool said it did, like "Added: milk"
};
export type ChangesResponse = { changes: ChangeEntry[] };

/**
 * The Jobs tab: every job, and the names it can text (never their numbers).
 */
export type JobsResponse = { jobs: JobDetails[]; people: string[] };
export type JobFormBody = Omit<JobDetails, "lastSentAt" | "nextSendAt">;
