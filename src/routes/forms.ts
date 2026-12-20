import type { FastifyReply, FastifyRequest } from "fastify";
import { checkAdminPassword } from "../auth/password-hash.ts";
import { ServiceError } from "../errors.ts";

/** The text typed into a form field. Empty when the field was not sent. */
export function formValue(request: FastifyRequest, name: string): string {
  const body = (request.body ?? {}) as Record<string, string>;
  return Object.hasOwn(body, name) ? (body[name] ?? "") : "";
}

/** Turns the message of a ServiceError into a sentence. */
export function sentence(message: string): string {
  return `${message.charAt(0).toUpperCase()}${message.slice(1)}.`;
}

/** Checks the fields of new-password.eta. Returns undefined when they can be used. */
export function newPasswordErrors(request: FastifyRequest): Record<string, string> | undefined {
  const password = formValue(request, "password");
  try {
    checkAdminPassword(password, "password");
  } catch (error) {
    if (error instanceof ServiceError) return { password: sentence(error.message) };
    throw error;
  }
  if (formValue(request, "repeat") === password) return undefined;
  return { repeat: "The passwords do not match." };
}

/** Shows the form again with how long to wait. */
export function tooManyAttempts(reply: FastifyReply, view: string, seconds: number): FastifyReply {
  const minutes = Math.ceil(seconds / 60);
  return reply
    .code(429)
    .header("retry-after", seconds)
    .page(view, {
      error: `Too many wrong attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
    });
}
