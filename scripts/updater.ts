import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { runGit } from "./git.ts";

/**
 * The folders an update swaps, since git doesn't have them.
 */
const BUILT_FOLDERS = ["node_modules", "dist"];

export type UpdaterOptions = {
  /**
   * the project folder
   */
  folder: string;
  /**
   * whether a commit passed GitHub's checks
   */
  hasPassedChecks: (commit: string) => Promise<boolean>;
  /**
   * installs the packages and builds the pages in a folder with the new version
   */
  build: (folder: string) => Promise<void>;
};

/**
 * Gets new versions from the main branch on GitHub. A new version is built in a folder of its own while the old one
 * runs, so putting it in place takes a moment, and so does putting the old one back.
 */
export class Updater {
  #options: UpdaterOptions;
  #running: string;
  #newFolder: string; // the next version, while it's being built
  #oldFolder: string; // the packages and pages of the last version, until the new one works
  #broken = new Set<string>(); // versions that were tried here and didn't work

  /**
   * @param running the commit that's running now
   */
  constructor(options: UpdaterOptions, running: string) {
    this.#options = options;
    this.#running = running;
    this.#newFolder = path.join(options.folder, ".update", "new");
    this.#oldFolder = path.join(options.folder, ".update", "old");
  }

  /**
   * Looks for a newer version on GitHub.
   *
   * @returns its commit, or null if there's none, its checks haven't passed (yet), or it didn't work before
   * @throws if this folder can't be updated, like when it has changes of its own
   */
  async findUpdate(): Promise<string | null> {
    const { folder, hasPassedChecks } = this.#options;
    await runGit(folder, "fetch", "--quiet", "origin", "main");
    const latest = await runGit(folder, "rev-parse", "origin/main");
    if (latest === this.#running || this.#broken.has(latest)) return null;
    await this.#checkFolder(latest);
    return (await hasPassedChecks(latest)) ? latest : null;
  }

  /**
   * @throws if updating would touch someone's own work
   */
  async #checkFolder(latest: string): Promise<void> {
    const { folder } = this.#options;
    const branch = await runGit(folder, "branch", "--show-current");
    if (branch !== "main") throw new Error(`this folder is on the branch "${branch}" and not on main`);
    if (await runGit(folder, "status", "--porcelain", "--untracked-files=no"))
      throw new Error("this folder has changes that aren't committed");
    await runGit(folder, "merge-base", "--is-ancestor", "HEAD", latest).catch(() => {
      throw new Error("this folder has commits that aren't on GitHub");
    });
  }

  /**
   * Builds a new version next to the one that's running.
   *
   * @throws if it can't be built. Its checks passed, so that's most likely a problem that goes away, like no internet.
   */
  async prepare(commit: string): Promise<void> {
    await this.cleanUp();
    await runGit(this.#options.folder, "worktree", "add", "--quiet", "--detach", this.#newFolder, commit);
    await this.#options.build(this.#newFolder);
    for (const name of BUILT_FOLDERS)
      if (!existsSync(path.join(this.#newFolder, name))) throw new Error(`the build made no ${name} folder`);
  }

  /**
   * Puts a prepared version in place. The home server has to be stopped.
   *
   * @throws if this folder changed in the meantime. Then nothing is swapped.
   */
  async install(commit: string): Promise<void> {
    const { folder } = this.#options;
    await this.#checkFolder(commit);
    this.#broken.add(commit); // until keep() says it works
    await runGit(folder, "merge", "--quiet", "--ff-only", commit);
    mkdirSync(this.#oldFolder, { recursive: true });
    for (const name of BUILT_FOLDERS) {
      renameSync(path.join(folder, name), path.join(this.#oldFolder, name));
      renameSync(path.join(this.#newFolder, name), path.join(folder, name));
    }
  }

  /**
   * Remembers that the new version works, and throws the old one away.
   */
  async keep(commit: string): Promise<void> {
    this.#running = commit;
    this.#broken.delete(commit);
    await this.cleanUp();
  }

  /**
   * Puts the old version back, wherever installing the new one stopped. It isn't tried again until there's a newer one.
   * Run cleanUp once the server is back.
   */
  async undo(commit: string): Promise<void> {
    const { folder } = this.#options;
    for (const name of BUILT_FOLDERS) {
      const oldCopy = path.join(this.#oldFolder, name);
      if (!existsSync(oldCopy)) continue; // it was never swapped
      // Moved aside and not deleted, since deleting takes seconds, and the server is waiting.
      const newCopy = path.join(folder, name);
      if (existsSync(newCopy)) renameSync(newCopy, path.join(this.#newFolder, name));
      renameSync(oldCopy, newCopy);
    }
    // Only takes back what install did. If someone switched branches or committed in the meantime, that stays. And
    // --keep refuses to throw away changes to files.
    const branch = await runGit(folder, "branch", "--show-current");
    if (branch === "main" && (await runGit(folder, "rev-parse", "HEAD")) === commit)
      await runGit(folder, "reset", "--quiet", "--keep", this.#running);
  }

  /**
   * Lists the files that are different between the running version and another one.
   */
  async listChangedFiles(commit: string): Promise<string[]> {
    const files = await runGit(this.#options.folder, "diff", "--name-only", this.#running, commit);
    return files.split("\n").filter(Boolean);
  }

  /**
   * Removes what's left of the last update.
   */
  async cleanUp(): Promise<void> {
    rmSync(path.dirname(this.#newFolder), { recursive: true, force: true });
    await runGit(this.#options.folder, "worktree", "prune");
  }
}
