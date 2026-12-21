import type { z } from "zod";
import { SmbctlError } from "./samba/smbctl.ts";

/** "stale": the configuration has another revision than the one the change was based on. */
export type ServiceErrorCode = "invalid" | "not-found" | "conflict" | "stale" | "busy" | "failed";

/** An error with a message that can be shown to the administrator as it is. */
export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  /** The input field an "invalid" or "conflict" error is about, such as "name". */
  readonly field: string | undefined;

  constructor(
    code: ServiceErrorCode,
    message: string,
    options: ErrorOptions & { field?: string } = {},
  ) {
    super(message, options);
    this.name = "ServiceError";
    this.code = code;
    this.field = options.field;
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

/** Samba's own text from before a plain message replaced it, found along the cause chain. */
export function detailOf(error: unknown): string | undefined {
  let current = error;
  for (let step = 0; step < 10; step++) {
    if (current instanceof SmbctlError && current.original !== undefined) return current.original;
    if (!(current instanceof Error) || current.cause === undefined) return undefined;
    current = current.cause;
  }
  return undefined;
}
