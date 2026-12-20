import type { FastifyReply, FastifyRequest } from "fastify";

/** The text typed into a form field. Empty when the field was not sent. */
export function formValue(request: FastifyRequest, name: string): string {
  const body = (request.body ?? {}) as Record<string, string>;
  return Object.hasOwn(body, name) ? (body[name] ?? "") : "";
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
