import type { z } from "zod";
import { SmbctlError } from "./samba/smbctl.ts";

/** "stale": the configuration has another revision than the one the change was based on. */
export type ServiceErrorCode = "invalid" | "not-found" | "conflict" | "stale" | "busy" | "failed";

/** An error with a message that can be shown to the administrator as it is. */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  /** The input field an "invalid" or "conflict" error is about, such as "name". */
  readonly field: string | undefined;
  /** The error from undoing a failed step, when the undo failed too. */
  readonly undoCause: unknown;

  constructor(
    code: ServiceErrorCode,
    message: string,
    options: ErrorOptions & { field?: string; undoCause?: unknown } = {},
  ) {
    super(message, options);
    this.name = "ServiceError";
    this.code = code;
    this.field = options.field;
    this.undoCause = options.undoCause;
  }
}

/** Returns the validated value or throws an "invalid" ServiceError. */
export function parseField<T>(
  schema: z.ZodType<T>,
  field: string,
  label: string,
  value: unknown,
): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const problem = result.error.issues[0]?.message ?? "is invalid";
  throw new ServiceError("invalid", `${label} ${problem}`, { field });
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The first original text found along the cause chain of one error. */
function originalAlong(error: unknown): string | undefined {
  let current = error;
  for (let step = 0; step < 10; step++) {
    if (current instanceof SmbctlError && current.original !== undefined) return current.original;
    if (!(current instanceof Error) || current.cause === undefined) return undefined;
    current = current.cause;
  }
  return undefined;
}

/**
 * Samba's own text from before a plain message replaced it, found along the cause chain. When a
 * step and its undo both failed, the original of the step comes first, then that of the undo.
 */
export function detailOf(error: unknown): string | undefined {
  const found = [originalAlong(error)];
  let current = error;
  for (let step = 0; step < 10 && current instanceof Error; step++) {
    if (current instanceof ServiceError && current.undoCause !== undefined) {
      found.push(originalAlong(current.undoCause));
      break;
    }
    current = current.cause;
  }
  const texts = found.filter((text): text is string => text !== undefined);
  return texts.length === 0 ? undefined : texts.join("\n");
}
