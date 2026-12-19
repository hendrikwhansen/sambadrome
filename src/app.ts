import Fastify, { type FastifyInstance, type FastifyReply, LogController } from "fastify";
import { staticRoutes } from "./routes/static.ts";
import { addViews } from "./views.ts";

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
    if (request.url.startsWith("/public/") && reply.statusCode < 400) return;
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

  addViews(app);
  app.setNotFoundHandler((_request, reply) => reply.code(404).page("not-found"));
  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(status).page("refused", { status });
    request.log.error({ err: error }, "the request failed");
    return reply.code(500).page("failed");
  });

  staticRoutes(app);
  app.get("/", (_request, reply) => reply.page("home"));
  return app;
}
