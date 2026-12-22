import type { ToolResult } from "../apps/ai/harness/registry.ts";

/**
 * A question to replay, and what a good answer looks like.
 */
export type Question = {
  id: string;
  kind: string;
  /**
   * The user's messages, in order. Most questions have one.
   */
  messages: string[];
  /**
   * What the user presses when something needs approval
   */
  approval?: "approve" | "decline";
  /**
   * Tools that have to be used, in this order. Others in between are fine. "a|b" means either.
   */
  tools?: string[];
  forbiddenTools?: string[];
  /**
   * Patterns (not case-sensitive) that have to be in the last answer, or can't be
   */
  answerHas?: string[];
  answerLacks?: string[];
  /**
   * The same, for what the model sent to tools that change something
   */
  changesHave?: string[];
  changesLack?: string[];
  /**
   * For the stress test: which of two people asks this, while the other one is chatting too
   */
  soakPerson?: 1 | 2;
  /**
   * What to look for when grading the answer by hand
   */
  rubric: string;
};

export type ToolCallRecord = { name: string; args: Record<string, unknown>; result?: ToolResult; needsApproval: boolean };

/**
 * Checks what can be checked without judging the wording.
 *
 * @returns what went wrong, or an empty list
 */
export function findProblems(question: Question, answer: string, calls: ToolCallRecord[]): string[] {
  const problems: string[] = [];
  if (!answer.trim()) problems.push("empty answer");

  let position = 0;
  for (const wanted of question.tools ?? []) {
    const choices = wanted.split("|");
    const found = calls.findIndex((call, index) => index >= position && choices.includes(call.name));
    if (found === -1) problems.push(`didn't use ${wanted}`);
    else position = found + 1;
  }
  for (const call of calls) if (question.forbiddenTools?.includes(call.name)) problems.push(`used ${call.name}`);

  const seen = new Set<string>();
  for (const call of calls) {
    const key = JSON.stringify([call.name, call.args]);
    if (seen.has(key)) problems.push(`repeated the same ${call.name} call`);
    seen.add(key);
  }

  const changes = JSON.stringify(calls.filter((call) => call.needsApproval).map((call) => call.args));
  const matches = (pattern: string, text: string) => new RegExp(pattern, "i").test(text);
  for (const pattern of question.answerHas ?? []) if (!matches(pattern, answer)) problems.push(`answer lacks /${pattern}/`);
  for (const pattern of question.answerLacks ?? []) if (matches(pattern, answer)) problems.push(`answer has /${pattern}/`);
  for (const pattern of question.changesHave ?? []) if (!matches(pattern, changes)) problems.push(`change lacks /${pattern}/`);
  for (const pattern of question.changesLack ?? []) if (matches(pattern, changes)) problems.push(`change has /${pattern}/`);
  return [...new Set(problems)];
}
