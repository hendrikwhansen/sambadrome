import { randomBytes, timingSafeEqual } from "node:crypto";
import { messageOf } from "../errors.ts";
import type { Admin, AdminStore } from "./admin-store.ts";

interface SetupOptions {
  admin: AdminStore;
  /** Writes one line of plain text to the container's log. */
  log: (line: string) => void;
  /** Where the web UI is reached, such as "http://192.168.1.10:8445". */
  url?: string | undefined;
}

/**
 * Follows admin.json, which reset-admin can delete at any time. While it does not exist, there is
 * a setup token, which is written to the log and kept only in memory.
 */
export class SetupMode {
  readonly #options: SetupOptions;
  #state: "unknown" | "setup" | "ready" | "unusable" = "unknown";
  #token = "";
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: SetupOptions) {
    this.#options = options;
  }

  /** Returns the content of admin.json, or undefined in setup mode. Throws when it is unusable. */
  check(): Promise<Admin | undefined> {
    return this.#oneAtATime(() => this.#load());
  }

  /** Sets the first admin password. Returns undefined when the token is wrong. */
  claim(token: string, password: string): Promise<Admin | undefined> {
    return this.#oneAtATime(async () => {
      if ((await this.#load()) === undefined && !this.#isToken(token)) return undefined;
      // Refuses by itself when there is a password already.
      const admin = await this.#options.admin.create(password);
      this.#enter("ready");
      return admin;
    });
  }

  /** Keeps a check that started before a claim from bringing setup mode back after it. */
  #oneAtATime<T>(action: () => Promise<T>): Promise<T> {
    const result = this.#last.then(action);
    this.#last = result.catch(() => {});
    return result;
  }

  async #load(): Promise<Admin | undefined> {
    try {
      const admin = await this.#options.admin.load();
      this.#enter(admin === undefined ? "setup" : "ready");
      return admin;
    } catch (error) {
      this.#enter("unusable", messageOf(error));
      throw error;
    }
  }

  #enter(state: "setup" | "ready" | "unusable", problem = ""): void {
    if (state === this.#state) return;
    this.#state = state;
    this.#token = state === "setup" ? randomBytes(16).toString("hex") : "";
    const { log, url } = this.#options;
    if (state === "setup") {
      log("sambadrome: the web UI has no admin password yet. Open this address to set one:");
      log(
        `sambadrome:   ${url ? `${url}/setup` : "/setup on the web UI, such as http://<server>:8445/setup"}`,
      );
      log(`sambadrome: setup token: ${this.#token}`);
    }
    if (state === "unusable") {
      log(`sambadrome: error: ${problem}`);
      log("sambadrome: the web UI is closed. Restore the file from a backup, or run reset-admin");
    }
  }

  #isToken(text: string): boolean {
    const given = Buffer.from(text.trim());
    const expected = Buffer.from(this.#token);
    return (
      expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected)
    );
  }
}
