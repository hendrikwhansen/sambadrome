import Fastify, { type FastifyInstance, type FastifyReply, LogController } from "fastify";
import type { AuditLog } from "./audit/audit-log.ts";
import type { AdminStore } from "./auth/admin-store.ts";
import { createAttempts } from "./auth/attempts.ts";
import { addSessions } from "./auth/session.ts";
import type { SetupMode } from "./auth/setup-mode.ts";
import { ConfigError } from "./config/store.ts";
import { detailOf, ServiceError } from "./errors.ts";
import { accountRoutes } from "./routes/account.ts";
import { auditRoutes } from "./routes/audit.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { sentence } from "./routes/forms.ts";
import { loginRoutes } from "./routes/login.ts";
import { setupRoutes } from "./routes/setup.ts";
import { shareRoutes } from "./routes/shares.ts";
import { staticRoutes } from "./routes/static.ts";
import { userRoutes } from "./routes/users.ts";
import type { ServiceContext } from "./samba/transaction.ts";
import {
  PLAIN_TEXT,
  refuseUnreadable,
  SECURITY_HEADERS,
  SecureResponse,
} from "./security-headers.ts";
import type { Settings } from "./settings.ts";
import { addViews } from "./views.ts";

declare module "fastify" {
  interface FastifyRequest {
    /** The visitor's address. Unlike request.ip, it is still there when the visitor has left. */
    address: string;
  }
  interface FastifyInstance {
    /** Where every change and login is recorded. */
    audit: AuditLog;
  }
}

export interface AppOptions {
  settings: Settings;
  /** Makes every change to shares and users, like the CLI does. */
  service: ServiceContext;
  setup: SetupMode;
  admin: AdminStore;
  /** Where every change and login is recorded. */
  audit: AuditLog;
  /** Encrypts the session cookies. 32 bytes. */
  sessionKey: Buffer;
  /** Receives the log, one JSON object per line. Left out, nothing is logged. */
  log?: { write(line: string): void };
}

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
    trustProxy: options.settings.trustedProxy ?? false,
    bodyLimit: 16 * 1024,
    // Requests that are refused before the hooks run need the security headers too.
    http: { ServerResponse: SecureResponse },
    clientErrorHandler: refuseUnreadable,
    // A URL that cannot be decoded reaches neither the hooks nor the error handler below.
    frameworkErrors: (_error, _request, reply: FastifyReply) =>
      reply.code(400).headers(SECURITY_HEADERS).type(PLAIN_TEXT).send("Bad request.\n"),
  });

  app.decorate("audit", options.audit);
  app.decorateRequest("address", "");
  app.addHook("onRequest", async (request, reply) => {
    request.address = request.ip;
    reply.headers(SECURITY_HEADERS);
  });
  // Only these fields, so that form contents, cookies and query strings never reach the log.
  app.addHook("onResponse", async (request, reply) => {
    const path = request.url.split("?", 1)[0];
    // Static files and the status refresh of an open dashboard would fill the log.
    if ((request.url.startsWith("/public/") || path === "/status") && reply.statusCode < 400)
      return;
    request.log.info(
      {
        method: request.method,
        path,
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

  addViews(app, { serverName: options.settings.discovery?.name });
  await addSessions(app, {
    settings: options.settings,
    setup: options.setup,
    key: options.sessionKey,
  });
  const attempts = await createAttempts(app);
  app.setNotFoundHandler((_request, reply) => reply.code(404).page("not-found"));
  app.setErrorHandler<Error & { statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    // Only the CSRF check answers 403.
    if (status === 403) return reply.code(403).page("expired");
    if (status >= 400 && status < 500) return reply.code(status).page("refused", { status });
    if (error instanceof ServiceError && error.code === "not-found") {
      return reply.code(404).page("not-found");
    }
    if (error instanceof ServiceError || error instanceof ConfigError) {
      const detail = detailOf(error);
      if (detail === undefined) request.log.warn(error.message);
      else request.log.warn({ original: detail }, error.message);
      const conflict = error instanceof ServiceError && error.code === "conflict";
      return reply
        .code(conflict ? 409 : 500)
        .page("failed", { reason: sentence(error.message), detail });
    }
    request.log.error({ err: error }, "the request failed");
    return reply.code(500).page("failed");
  });

  staticRoutes(app);
  setupRoutes(app, { setup: options.setup, attempts });
  loginRoutes(app, { admin: options.admin, attempts });
  accountRoutes(app, { admin: options.admin, attempts });
  dashboardRoutes(app, options.service, options.settings);
  shareRoutes(app, options.service);
  userRoutes(app, options.service);
  auditRoutes(app);
  return app;
}
