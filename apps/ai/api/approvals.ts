import { randomUUID } from "node:crypto";
import type { ApprovalReply } from "../harness/session.ts";
import type { ApprovalOutcome } from "./protocol.ts";

type Answer = (reply: ApprovalReply, outcome: ApprovalOutcome) => void;

export type WaitOptions = {
  /**
   * who may answer; null when login is off
   */
  user: string | null;
  /**
   * aborted when there's no point in waiting anymore, like when the page closed
   */
  signal: AbortSignal;
  onAsk: (id: string) => void;
  onAnswered: (id: string, outcome: ApprovalOutcome, reply?: ApprovalReply) => void;
};

/**
 * Tool calls that are waiting for someone's OK. Each one has a random ID that only goes to that person's own page.
 * Only they can answer it, never the model.
 */
export class Approvals {
  #waiting = new Map<string, { user: string | null; answer: Answer }>();

  /**
   * Asks, and waits for the answer.
   *
   * @throws if the signal is aborted first, or already was
   */
  wait({ user, signal, onAsk, onAnswered }: WaitOptions): Promise<ApprovalReply> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const stopWaiting = () => {
        this.#waiting.delete(id);
        signal.removeEventListener("abort", giveUp);
      };
      const giveUp = () => {
        stopWaiting();
        onAnswered(id, "no_answer");
        reject(signal.reason);
      };
      const answer: Answer = (reply, outcome) => {
        stopWaiting();
        onAnswered(id, outcome, reply);
        resolve(reply);
      };
      this.#waiting.set(id, { user, answer });
      signal.addEventListener("abort", giveUp, { once: true });
      onAsk(id);
    });
  }

  /**
   * @returns false if nothing is waiting with this ID, or it's someone else's
   */
  answer(id: string, user: string | null, reply: ApprovalReply, outcome: ApprovalOutcome): boolean {
    const waiting = this.#waiting.get(id);
    if (!waiting || waiting.user !== user) return false;
    waiting.answer(reply, outcome);
    return true;
  }
}
