import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { projectRoot } from "../src/config.ts";
import { type ReadyMessage, STOP_WHEN_FREE } from "../src/updates/messages.ts";

const START_TIMEOUT_MS = 90_000;

/**
 * The home server, running as its own program, so an update can swap it while Kitchen, Family Hub and the tunnel
 * stay up.
 */
export class HomeServer {
  /**
   * Its exit code, once it stops: 1 if it couldn't run or was killed.
   */
  readonly exited: Promise<number>;
  /**
   * The apps that couldn't start, once the server is up. Never settles if it doesn't get that far.
   */
  readonly #ready: Promise<string[]>;
  #program: ChildProcess;

  /**
   * @param args what to run with Node, like ["src/server.ts"]
   * @param folder the project it's in
   */
  constructor(args: string[], folder = projectRoot) {
    this.#program = spawn(process.execPath, args, { cwd: folder, stdio: ["inherit", "inherit", "inherit", "ipc"] });
    this.exited = new Promise((resolve) => {
      this.#program.on("error", () => resolve(1));
      this.#program.on("exit", (code) => resolve(code ?? 1));
    });
    this.#ready = new Promise((resolve) => {
      this.#program.on("message", (message: ReadyMessage) => {
        if (message.ready) resolve(message.brokenApps);
      });
    });
  }

  /**
   * Waits until the server is up.
   *
   * @returns the names of the apps that couldn't start
   * @throws if it stops first, or takes too long
   */
  async waitUntilReady(timeoutMs = START_TIMEOUT_MS): Promise<string[]> {
    let timer: NodeJS.Timeout | undefined;
    const tooLate = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("it took too long to start")), timeoutMs);
    });
    const stopped = this.exited.then((code) => {
      throw new Error(`it stopped while starting (exit code ${code})`);
    });
    try {
      return await Promise.race([this.#ready, stopped, tooLate]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Waits to see if the server keeps running for a while.
   *
   * @throws if it stops
   */
  async waitWhileUp(forMs: number): Promise<void> {
    const stopped = this.exited.then((code) => {
      throw new Error(`it stopped soon after starting (exit code ${code})`);
    });
    await Promise.race([wait(forMs, undefined, { ref: false }), stopped]);
  }

  /**
   * Asks the server to stop once nobody is using the AI, and waits for that. It can take a while.
   *
   * @returns its exit code
   */
  async stopWhenFree(): Promise<number> {
    if (this.#program.connected) this.#program.send(STOP_WHEN_FREE, () => {}); // it may have just stopped by itself
    return this.exited;
  }

  /**
   * Stops the server now.
   *
   * @returns its exit code
   */
  async stop(): Promise<number> {
    this.#program.kill("SIGTERM");
    const timer = setTimeout(() => this.#program.kill("SIGKILL"), 10_000);
    const exitCode = await this.exited;
    clearTimeout(timer);
    return exitCode;
  }
}
