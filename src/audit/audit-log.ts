// The audit log: one JSON object per line in /data/config/audit.log, for every change and login.
// It never holds passwords, password hashes, setup tokens, session IDs or CSRF tokens.
// The web UI and the CLI are two processes that both append to it, each under the audit lock.
import { appendFile, open, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { FileLock } from "../config/lock.ts";
import { ServiceError } from "../errors.ts";
import { auditLogMaxBytes } from "../settings.ts";

export const AUDIT_ACTIONS = [
  "user.add",
  "user.passwd",
  "user.enable",
  "user.disable",
  "user.del",
  "share.add",
  "share.edit",
  "share.del",
  "access.grant",
  "access.revoke",
  "login",
  "logout",
  "setup",
  "admin.passwd",
  "admin.reset",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  /** UTC, ISO 8601. */
  time: string;
  actor: "admin" | "cli";
  source: "web" | "cli";
  /** The client address, for the web UI only. */
  address?: string | undefined;
  action: AuditAction;
  target?: string | undefined;
  /** Only for access.grant. */
  level?: "r" | "rw" | undefined;
  /**
   * Only for share.del: what happened to the files. A deletion first writes an entry with
   * "deleting" and then one with the outcome. An older entry has none.
   */
  files?: "deleting" | "deleted" | "kept" | "partly" | undefined;
  result: "ok" | "failed";
  /** The plain message, when the action failed. */
  error?: string | undefined;
  /** The untranslated Samba text, when it differs from `error`. */
  original?: string | undefined;
}

export type NewAuditEntry = Omit<AuditEntry, "time">;

const entrySchema = z.object({
  time: z.string(),
  actor: z.enum(["admin", "cli"]),
  source: z.enum(["web", "cli"]),
  address: z.string().optional(),
  action: z.enum(AUDIT_ACTIONS),
  target: z.string().optional(),
  level: z.enum(["r", "rw"]).optional(),
  files: z.enum(["deleting", "deleted", "kept", "partly"]).optional(),
  result: z.enum(["ok", "failed"]),
  error: z.string().optional(),
  original: z.string().optional(),
});

export class AuditLog {
  readonly file: string;
  readonly rotated: string;
  readonly #lock: FileLock;
  readonly #maxBytes: number;

  constructor(options: { dir: string; lock: FileLock; maxBytes: number }) {
    this.file = join(options.dir, "audit.log");
    this.rotated = join(options.dir, "audit.log.1");
    this.#lock = options.lock;
    this.#maxBytes = options.maxBytes;
  }

  async append(entry: NewAuditEntry): Promise<void> {
    // The key order is fixed here, and undefined fields are left out by JSON.stringify.
    const line = `${JSON.stringify({
      time: new Date().toISOString(),
      actor: entry.actor,
      source: entry.source,
      address: entry.address,
      action: entry.action,
      target: entry.target,
      level: entry.level,
      files: entry.files,
      result: entry.result,
      error: entry.error,
      original: entry.original,
    })}\n`;
    await this.#locked(async () => {
      const info = await stat(this.file).catch(() => undefined);
      let text = line;
      if (info?.isFile() && info.size > 0) {
        // A cut write left a partial line: end it so this entry stays on its own line. The
        // newline that does so counts in the size, too.
        const ending = (await endsWithNewline(this.file, info.size)) ? "" : "\n";
        if (info.size + Buffer.byteLength(ending) + Buffer.byteLength(line) > this.#maxBytes) {
          await rename(this.file, this.rotated);
        } else {
          text = `${ending}${line}`;
        }
      }
      await appendFile(this.file, text, { mode: 0o640 });
    });
  }

  /** All entries of both files, newest first. Lines that cannot be used are skipped. */
  async read(): Promise<AuditEntry[]> {
    return this.#locked(async () => {
      const text = `${await readText(this.rotated)}${await readText(this.file)}`;
      const entries: AuditEntry[] = [];
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          entries.push(entrySchema.parse(JSON.parse(line)) as AuditEntry);
        } catch {
          // Not an entry: skipped.
        }
      }
      return entries.reverse();
    });
  }

  async #locked<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await this.#lock.run(action);
    } catch (error) {
      if (error instanceof ServiceError && error.code === "busy") {
        throw new Error("the audit log is locked by another process");
      }
      throw error;
    }
  }
}

async function endsWithNewline(file: string, size: number): Promise<boolean> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(1);
    await handle.read(buffer, 0, 1, size - 1);
    return buffer[0] === 0x0a;
  } finally {
    await handle.close();
  }
}

async function readText(file: string): Promise<string> {
  try {
    const text = await readFile(file, "utf8");
    return text === "" || text.endsWith("\n") ? text : `${text}\n`;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

export function containerAuditLog(env: Readonly<Record<string, string | undefined>>): AuditLog {
  return new AuditLog({
    dir: "/data/config",
    lock: new FileLock("/run/sambadrome", 10_000, "audit"),
    maxBytes: auditLogMaxBytes(env),
  });
}
