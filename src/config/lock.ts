import { randomUUID } from "node:crypto";
import { link, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ServiceError } from "../errors.ts";

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/** Lets one process at a time change the configuration: the CLI and the web UI. */
export class FileLock {
  readonly #file: string;
  readonly #takeover: string;
  readonly #dir: string;
  readonly #timeoutMs: number;

  constructor(dir: string, timeoutMs = 10_000, name = "config") {
    this.#dir = dir;
    this.#file = join(dir, `${name}.lock`);
    this.#takeover = join(dir, `${name}.lock.takeover`);
    this.#timeoutMs = timeoutMs;
  }

  async run<T>(action: () => Promise<T>): Promise<T> {
    await this.#acquire();
    try {
      return await action();
    } finally {
      await unlink(this.#file).catch(() => {});
    }
  }

  async #acquire(): Promise<void> {
    // The file is linked into place, so it always holds a whole PID when others see it.
    const own = join(this.#dir, `.${randomUUID()}.tmp`);
    await writeFile(own, String(process.pid), { flag: "wx" });
    try {
      const deadline = Date.now() + this.#timeoutMs;
      while (!(await this.#tryLink(own, this.#file))) {
        await this.#removeIfStale(own);
        if (Date.now() >= deadline) {
          throw new ServiceError(
            "busy",
            "another change is in progress. Try again in a moment, or restart the container if this keeps happening",
          );
        }
        await sleep(100);
      }
    } finally {
      await unlink(own).catch(() => {});
    }
  }

  async #tryLink(own: string, file: string): Promise<boolean> {
    try {
      await link(own, file);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    }
  }

  /**
   * Removes a lock whose process no longer runs. Only one process at a time may do it, and it checks
   * the lock again first, because another one may have removed it and taken a new lock meanwhile.
   * If a process is killed in here, changes are refused until a restart empties the folder.
   */
  async #removeIfStale(own: string): Promise<void> {
    if (!(await this.#isStale()) || !(await this.#tryLink(own, this.#takeover))) return;
    try {
      if (await this.#isStale()) await unlink(this.#file).catch(() => {});
    } finally {
      await unlink(this.#takeover).catch(() => {});
    }
  }

  async #isStale(): Promise<boolean> {
    const holder = await readFile(this.#file, "utf8").catch(() => undefined);
    return holder !== undefined && !isRunning(Number(holder));
  }
}
