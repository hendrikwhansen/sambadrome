import type { FastifyRequest } from "fastify";

/** The text typed into a form field. Empty when the field was not sent. */
export function formValue(request: FastifyRequest, name: string): string {
  const body = (request.body ?? {}) as Record<string, string>;
  return Object.hasOwn(body, name) ? (body[name] ?? "") : "";
}
