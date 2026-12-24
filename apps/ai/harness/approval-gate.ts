import { describeError } from "./logger.ts";
import type { ToolRegistry, ToolResult } from "./registry.ts";

/**
 * A tool call waiting for the user's OK.
 */
export type ApprovalRequest = {
  name: string;
  /**
   * What the user is asked, like "Add this recipe to Kitchen?"
   */
  title: string;
  args: Record<string, unknown>;
  /**
   * What exactly would change, for tools that can work it out beforehand
   */
  preview?: string;
  /**
   * The link it's about to open, when that's what the question is about. Each link needs its own OK, so
   * there's no "allow for this chat".
   */
  link?: string;
  /**
   * The user has to see every single call, so there's no "allow for this chat" here either.
   */
  askEveryTime?: boolean;
};

/**
 * How the user answered: approved (and how), or declined.
 */
export type ApprovalAnswer = { approved: true; how: "approved" | "allowed_for_chat" } | Refusal;

/**
 * Why a tool call didn't run. message is what the user wants changed, in their own words.
 * "not_changed" means the model then sent the same call again, so the user wasn't asked.
 */
export type Refusal =
  | { approved: false; reason: "declined" | "no_answer" }
  | { approved: false; reason: "change_requested" | "not_changed"; message: string };

/**
 * Asks the user whether a tool may run. Must settle (declined is fine) when signal aborts.
 */
export type ApproveToolCall = (request: ApprovalRequest, signal: AbortSignal) => Promise<ApprovalAnswer>;

export type ApprovalGateOptions = {
  registry: ToolRegistry;
  runSignal: AbortSignal;
  toolTimeoutMs: number;
  /**
   * Asks the user before a tool that changes something runs. Without it those tools never run.
   */
  approveToolCall?: ApproveToolCall;
  /**
   * Whether the user typed this link or approved it before. Other links need their OK. Without it, all do.
   */
  isKnownLink?: (link: string) => boolean;
};

/**
 * What the gate decided about a call. It may run unless refused is set, which is then the call's result.
 */
export type GateDecision = {
  refused?: ToolResult;
  /**
   * How the user answered, when they were asked
   */
  approval?: ApprovalAnswer;
  linkApproval?: ApprovalAnswer;
};

/**
 * Decides whether a tool call may run, for one question. The model can't get around this: the answer comes from
 * the person, through the front end, never from the model's reply.
 */
export class ApprovalGate {
  /**
   * Whether the user left an approval unanswered, so they've likely walked away
   */
  wentUnanswered = false;
  #options: ApprovalGateOptions;
  /**
   * What the user just asked to change
   */
  #callToChange: { call: string; message: string } | null = null;

  constructor(options: ApprovalGateOptions) {
    this.#options = options;
  }

  /**
   * Checks one call, and asks the user if needed: first about a link they don't know, then about the change.
   *
   * @throws if the run ends while waiting
   */
  async checkCall(name: string, args: Record<string, unknown>): Promise<GateDecision> {
    const { registry, isKnownLink } = this.#options;
    const link = registry.getLink(name, args);
    const isNewLink = link !== null && !isKnownLink?.(link);
    const needsApproval = registry.needsApproval(name);
    const call = JSON.stringify([name, args]);

    // Models sometimes send the same thing again. Don't make the user turn it down twice.
    if (this.#callToChange?.call === call)
      return refuse({ approved: false, reason: "not_changed", message: this.#callToChange.message });
    // Don't make them sit through another wait.
    if (this.wentUnanswered && (isNewLink || needsApproval)) return refuse({ approved: false, reason: "no_answer" });

    let linkApproval: ApprovalAnswer | undefined;
    // The link comes first, since a preview may already open it.
    if (isNewLink) {
      linkApproval = await this.#askUser(call, {
        name,
        title: "Open this link?",
        args,
        preview: describeLink(link),
        link,
      });
      if (!linkApproval.approved)
        return { refused: decline(describeLinkRefusal(linkApproval)), approval: linkApproval, linkApproval };
    }
    if (!needsApproval) return { linkApproval };

    const preview = await this.#previewCall(name, args);
    if (preview && !preview.ok) return { refused: preview, linkApproval }; // it can't work, so there's nothing to ask
    const approval = await this.#askUser(call, {
      name,
      title: registry.getTitle(name),
      args,
      ...(preview ? { preview: preview.text } : {}),
      ...(registry.asksEveryTime(name) ? { askEveryTime: true } : {}),
    });
    return approval.approved ? { approval, linkApproval } : { ...refuse(approval), linkApproval };
  }

  async #askUser(call: string, request: ApprovalRequest): Promise<ApprovalAnswer> {
    const { approveToolCall, runSignal } = this.#options;
    const answer: ApprovalAnswer = approveToolCall
      ? await approveToolCall(request, runSignal)
      : { approved: false, reason: "no_answer" };
    runSignal.throwIfAborted(); // the run ended while waiting
    this.#callToChange =
      !answer.approved && answer.reason === "change_requested" ? { call, message: answer.message } : null;
    if (!answer.approved && answer.reason === "no_answer") this.wentUnanswered = true;
    return answer;
  }

  /**
   * Works out what a call would change, for the user to approve.
   *
   * @returns null if the tool has no preview, or a failed result if the call can't work
   */
  async #previewCall(name: string, args: Record<string, unknown>): Promise<ToolResult | null> {
    const { registry, runSignal, toolTimeoutMs } = this.#options;
    try {
      const timeout = AbortSignal.timeout(registry.getTimeoutMs(name) ?? toolTimeoutMs);
      return await registry.previewTool(name, args, AbortSignal.any([runSignal, timeout]));
    } catch (error) {
      runSignal.throwIfAborted();
      return { ok: false, text: `Tool "${name}" failed: ${describeError(error)}` };
    }
  }
}

function decline(text: string): ToolResult {
  return { ok: false, declined: true, text };
}

function refuse(refusal: Refusal): GateDecision {
  return { refused: decline(describeRefusal(refusal)), approval: refusal };
}

/**
 * The full address a link really goes to, for the user to check.
 */
function describeLink(link: string): string {
  return URL.parse(link)?.href ?? link;
}

/**
 * What the model hears when the user didn't approve a tool call.
 */
function describeRefusal(refusal: Refusal): string {
  if (refusal.reason === "change_requested")
    return "Not done: nothing was changed. The user answered with a change, in their next message.";
  if (refusal.reason === "not_changed")
    return "Not done: nothing was changed. These are the same values the user just asked you to change.";
  const why = refusal.reason === "declined" ? "The user pressed Cancel" : "The user didn't answer in time";
  return `Not done: nothing was changed, and nothing is waiting for approval. ${why}. Tell them it wasn't done and ask what they'd like instead. Don't try it again unless they ask.`;
}

/**
 * What the model hears when the user didn't let it open a link.
 */
function describeLinkRefusal(refusal: Refusal): string {
  if (refusal.reason === "change_requested")
    return "The link wasn't opened. The user answered with a change, in their next message.";
  const why = refusal.reason === "declined" ? "the user chose not to open it" : "the user didn't answer in time";
  return `The link wasn't opened because ${why}, not because of a problem with the page. Say that in a few words and carry on without it. Don't try it again unless they ask.`;
}

/**
 * What the user wants changed, as a message from them. Local models follow the user's own messages
 * much better than the same words inside a tool result.
 */
export function writeChangeRequest(toolName: string, message: string): string {
  return `I didn't approve that ${toolName} call, so it isn't done. I want it changed: "${message}"\nCall ${toolName} again with new values that do what I said, and keep the rest the same. If I don't want it at all anymore, don't call it.`;
}
