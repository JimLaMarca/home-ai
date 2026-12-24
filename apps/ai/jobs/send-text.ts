import { execFile } from "node:child_process";

const SEND_TIMEOUT_MS = 60_000; // the first time, macOS waits for you to allow it

/**
 * Sends one text to a phone number or email address.
 */
export type SendText = (address: string, message: string) => Promise<void>;

/**
 * The number and the message are passed in separately, so nothing in them can run as a command.
 */
const SEND_SCRIPT = `
on run {toAddress, messageText}
  tell application "Messages"
    set iMessageAccount to first account whose service type is iMessage and enabled is true
    send messageText to participant toAddress of iMessageAccount
  end tell
end run`;

/**
 * Sends an iMessage with the Messages app on this Mac, from whoever is signed in there. Messages
 * only says that it took the message, not that it arrived.
 *
 * @throws with a plain reason, without the number or the message
 */
export const sendWithMessages: SendText = (address, message) =>
  new Promise((resolve, reject) => {
    execFile(
      "osascript",
      ["-e", SEND_SCRIPT, address, message],
      { timeout: SEND_TIMEOUT_MS },
      (error, _stdout, stderr) => {
        if (!error) return resolve();
        if (stderr.includes("-1743")) {
          reject(
            new Error(
              "home-ai isn't allowed to use Messages. Turn it on in System Settings → Privacy & Security → Automation.",
            ),
          );
        } else if (error.killed) {
          reject(new Error("Messages didn't answer. If the Mac is asking to allow it, click Allow."));
        } else {
          reject(
            new Error(
              `Messages couldn't send it (${/\((-?\d+)\)\s*$/.exec(stderr)?.[1] ?? "unknown error"}). Check that you're signed in to iMessage.`,
            ),
          );
        }
      },
    );
  });
