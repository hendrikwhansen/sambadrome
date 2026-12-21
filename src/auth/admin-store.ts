import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { syncFolder, writeFileAtomic } from "../config/atomic-file.ts";
import type { FileLock } from "../config/lock.ts";
import { formatIssues } from "../config/schema.ts";
import { ConfigError, errorCode } from "../config/store.ts";
import { ServiceError } from "../errors.ts";
import { hashPassword, isUsableHash } from "./password-hash.ts";

const ADMIN_VERSION = 1;

const adminSchema = z.strictObject({
  version: z.literal(ADMIN_VERSION),
  passwordHash: z.string().refine(isUsableHash, "is not a password hash"),
  /** New for every password. A session is only valid with the ID it was made with. */
  sessionId: z.uuid(),
});

export type Admin = z.infer<typeof adminSchema>;

/** The administrator's login, in admin.json. Without the file, Sambadrome is in setup mode. */
export class AdminStore {
  readonly file: string;
  readonly #dir: string;
  readonly #lock: FileLock;

  constructor(dir: string, lock: FileLock) {
    this.#dir = dir;
    this.#lock = lock;
    this.file = join(dir, "admin.json");
  }

  /**
   * Returns undefined only when the file does not exist. A file that cannot be used throws a
   * ConfigError: if it counted as missing, damage to it would open the installation to a new setup.
   */
  async load(): Promise<Admin | undefined> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch (error) {
      if (errorCode(error) === "ENOENT") return undefined;
      throw this.#error(`cannot be read (${errorCode(error) ?? error})`, error);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      // The parser's own message can quote the file, and with it the hash.
      throw this.#error("is not valid JSON");
    }
    const result = adminSchema.safeParse(raw);
    if (!result.success) throw this.#error(`has invalid content: ${formatIssues(result.error)}`);
    return result.data;
  }

  /** Sets the first password. Refused when there already is one. */
  async create(password: string): Promise<Admin> {
    return this.#save(password, undefined);
  }

  /** Replaces the password, which ends every session. Refused when `current` is no longer in force. */
  async changePassword(current: Admin, password: string): Promise<Admin> {
    return this.#save(password, current.sessionId);
  }

  /** Deletes the file, also one that cannot be used. Returns false when there was none. */
  async remove(): Promise<boolean> {
    return this.#lock.run(async () => {
      try {
        await unlink(this.file);
      } catch (error) {
        if (errorCode(error) === "ENOENT") return false;
        throw this.#error(`cannot be deleted (${errorCode(error) ?? error})`, error);
      }
      await syncFolder(this.#dir);
      return true;
    });
  }

  async #save(password: string, expectedSessionId: string | undefined): Promise<Admin> {
    const passwordHash = await hashPassword(password);
    return this.#lock.run(async () => {
      // Another browser or reset-admin may have been faster.
      if ((await this.load())?.sessionId !== expectedSessionId) {
        throw new ServiceError("conflict", "the admin password has just been changed elsewhere");
      }
      const admin: Admin = { version: ADMIN_VERSION, passwordHash, sessionId: randomUUID() };
      try {
        await writeFileAtomic(this.file, `${JSON.stringify(admin, null, 2)}\n`, 0o600);
      } catch (error) {
        throw this.#error(`cannot be written (${errorCode(error) ?? error})`, error);
      }
      return admin;
    });
  }

  #error(reason: string, cause?: unknown): ConfigError {
    return new ConfigError(this.file, reason, { cause });
  }
}
