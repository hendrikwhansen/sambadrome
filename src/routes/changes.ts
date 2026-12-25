import type { FastifyReply, FastifyRequest } from "fastify";
import { type AuditWhat, auditRequest, failureOf, reachedSamba } from "../audit/record.ts";
import type { Config } from "../config/schema.ts";
import { ConfigError } from "../config/store.ts";
import { detailOf, messageOf, ServiceError } from "../errors.ts";
import type { Notice } from "../samba/notices.ts";
import { SmbctlError } from "../samba/smbctl.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import { formValue, sentence } from "./forms.ts";

export interface Change {
  /** What the audit entry records. */
  audit: AuditWhat;
  /** Adds to the audit entry of a change that was made what only its notices tell. */
  made?: (notices: Notice[]) => Partial<AuditWhat>;
  /** Calls the service layer. Must pass the revision on, so that an old form is refused. */
  run: (revision: number) => Promise<Notice[]>;
  /**
   * Said on the next page and in the log, such as "User 'alice' was created." Never a password. A
   * function when only the notices of the change tell what to say.
   */
  done: string | ((notices: Notice[]) => string);
  /** The page to show when the change was made. */
  next: string;
  /** The page with the form, which is shown again when the change was refused. */
  form: {
    /** Its address, for the link that loads it again. */
    url: string;
    view: string;
    /** What the page shows, with the text that was typed, but never a password. */
    data: (config: Config) => object | Promise<object>;
  };
}

/** The revision in the form. NaN, which is refused, when there is none. */
function sentRevision(request: FastifyRequest): number {
  const text = formValue(request, "revision");
  return /^\d{1,15}$/.test(text) ? Number(text) : Number.NaN;
}

/** The status of the answer, or undefined for an error that the administrator cannot act on. */
function statusOf(error: unknown): number | undefined {
  if (error instanceof SmbctlError || error instanceof ConfigError) return 500;
  if (!(error instanceof ServiceError)) return undefined;
  const statuses = { invalid: 422, conflict: 409, stale: 409, busy: 503, failed: 500 };
  // Nothing to fill in again: the error handler shows that the page does not exist.
  return error.code === "not-found" ? undefined : statuses[error.code];
}

/** Makes the change a form asks for, and shows what was done on the next page or why it was not. */
export async function makeChange(
  request: FastifyRequest,
  reply: FastifyReply,
  service: ServiceContext,
  { run, done, next, form, audit, made }: Change,
): Promise<FastifyReply> {
  const revision = sentRevision(request);
  try {
    const notices = await run(revision);
    const said = typeof done === "function" ? done(notices) : done;
    request.session.set("notice", said);
    const warning = await auditRequest(request, { ...audit, ...made?.(notices) });
    // A change that wrote a line before this one, as deleting files does, may already say it.
    const warned = notices.some((notice) => notice.code === "audit-failed");
    request.session.set("notices", warning && !warned ? [...notices, warning] : notices);
    request.log.info(said);
    return reply.redirect(next, 303);
  } catch (error) {
    const status = statusOf(error);
    if (status === undefined) throw error;
    const detail = detailOf(error);
    if (status >= 500) {
      if (detail === undefined) request.log.warn(messageOf(error));
      else request.log.warn({ original: detail }, messageOf(error));
    }
    if (reachedSamba(error)) {
      const warning = await auditRequest(request, audit, failureOf(error));
      if (warning) request.session.set("notices", [warning]);
    }
    const reason = sentence(messageOf(error));
    // smbctl only says what is wrong. The service layer has undone the change.
    const message = error instanceof SmbctlError ? `The change was not made. ${reason}` : reason;
    const field = error instanceof ServiceError ? error.field : undefined;
    const stale = error instanceof ServiceError && error.code === "stale";
    const why =
      field === undefined ? { error: message, detail } : { errors: { [field]: message }, detail };
    let data: object;
    try {
      const config = await service.store.load();
      data = {
        ...(await form.data(config)),
        // The old revision, so that a change made elsewhere is still noticed the next time. A
        // change that was undone has given the configuration a new one, which is not such a change.
        revision: status === 500 ? config.revision : revision,
      };
    } catch {
      // For example because somebody else has deleted the user the page is about.
      return reply.code(status).page("failed", { reason: message, detail });
    }
    return reply
      .code(status)
      .page(form.view, { ...data, ...why, reload: stale ? form.url : undefined });
  }
}
