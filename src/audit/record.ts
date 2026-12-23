// What an audit entry for a change holds. The web UI and the CLI both use this, so they write the same.
import type { FastifyRequest } from "fastify";
import type { AccessLevel } from "../config/schema.ts";
import { ConfigError } from "../config/store.ts";
import { detailOf, messageOf, ServiceError } from "../errors.ts";
import type { Notice } from "../samba/notices.ts";
import { SmbctlError } from "../samba/smbctl.ts";
import type { AuditAction, AuditLog } from "./audit-log.ts";

export interface Who {
  actor: "admin" | "cli";
  source: "web" | "cli";
  address?: string;
}

export interface AuditWhat {
  action: AuditAction;
  target: string;
  level?: AccessLevel;
  /** For share.del that was made. "deleting" is written before the slow deletion. */
  files?: "deleting" | "deleted" | "kept" | "partly";
}

export interface AuditFailure {
  error: string;
  original?: string | undefined;
}

export const CLI: Who = { actor: "cli", source: "cli" };

/**
 * Whether a failed change got as far as config.json or Samba (D3). Every ConfigError counts, also
 * one from loading config.json before any smbctl call: a broken file is a fault of the server.
 */
export function reachedSamba(error: unknown): boolean {
  if (error instanceof SmbctlError || error instanceof ConfigError) return true;
  return error instanceof ServiceError && error.code === "failed";
}

/** The error and Samba's original text, for an entry with result "failed". */
export function failureOf(error: unknown): AuditFailure {
  return { error: messageOf(error), original: detailOf(error) };
}

/** Writes one entry. Returns undefined when it was written, otherwise the reason. Never throws. */
export async function writeEntry(
  log: AuditLog,
  who: Who,
  what: AuditWhat,
  failure?: AuditFailure,
): Promise<string | undefined> {
  try {
    await log.append({
      ...who,
      ...what,
      result: failure ? "failed" : "ok",
      error: failure?.error,
      original: failure?.original === failure?.error ? undefined : failure?.original,
    });
    return undefined;
  } catch (error) {
    return messageOf(error);
  }
}

/** The notice that says an entry could not be written. */
export function auditFailed(reason: string): Notice {
  return { level: "warning", code: "audit-failed", reason };
}

export function webWho(request: FastifyRequest): Who {
  return { actor: "admin", source: "web", address: request.address };
}

/** Writes an entry for a request. When that fails, logs why and returns the warning to show. */
export async function auditRequest(
  request: FastifyRequest,
  what: AuditWhat,
  failure?: AuditFailure,
): Promise<Notice | undefined> {
  const reason = await writeEntry(request.server.audit, webWho(request), what, failure);
  if (reason === undefined) return undefined;
  request.log.error(`audit log could not be written: ${reason}`);
  return auditFailed(reason);
}
