import Fastify, { type FastifyInstance, type FastifyReply, LogController } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    /** The visitor's address. Unlike request.ip, it is still there when the visitor has left. */
    address: string;
  }
}

export interface AppOptions {
  /** Receives the log, one JSON object per line. Left out, nothing is logged. */
  log?: { write(line: string): void };
}

const PLAIN_TEXT = "text/plain; charset=utf-8";

const SECURITY_HEADERS = {
  "content-security-policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "cache-control": "no-store",
};

/** Builds the web UI without listening, so that tests can send requests with inject(). */
export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const app: FastifyInstance = Fastify({
    logger: options.log
      ? {
          level: "info",
          base: undefined,
          timestamp: () => `,"time":"${new Date().toISOString()}"`,
          stream: options.log,
        }
      : false,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 16 * 1024,
    // A URL that cannot be decoded reaches neither the hooks nor the error handler below.
    frameworkErrors: (_error, _request, reply: FastifyReply) =>
      reply.code(400).headers(SECURITY_HEADERS).type(PLAIN_TEXT).send("Bad request.\n"),
  });

  app.decorateRequest("address", "");
  app.addHook("onRequest", async (request, reply) => {
    request.address = request.ip;
    reply.headers(SECURITY_HEADERS);
  });
  // Only these fields, so that form contents, cookies and query strings never reach the log.
  app.addHook("onResponse", async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        path: request.url.split("?", 1)[0],
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
        address: request.address,
      },
      "request",
    );
  });

  // Forms are the only bodies the web UI takes.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).type(PLAIN_TEXT).send("This page does not exist.\n"),
  );
  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    const own = status < 400 || status >= 500;
    if (own) request.log.error({ err: error }, "the request failed");
    return reply
      .code(own ? 500 : status)
      .type(PLAIN_TEXT)
      .send(own ? "Something went wrong. See the container's log.\n" : "Bad request.\n");
  });

  app.get("/", (_request, reply) => reply.type(PLAIN_TEXT).send("posh-samba\n"));
  return app;
}
