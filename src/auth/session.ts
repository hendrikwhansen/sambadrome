import csrfProtection from "@fastify/csrf-protection";
import secureSession from "@fastify/secure-session";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Notice } from "../samba/notices.ts";
import type { Settings } from "../settings.ts";
import type { Admin } from "./admin-store.ts";
import type { SetupMode } from "./setup-mode.ts";

declare module "@fastify/secure-session" {
  interface SessionData {
    /** Set at login. `id` is the sessionId that admin.json had at that moment. */
    login: { id: string; at: number };
    /** Says what was done. Shown once, on the next page. */
    notice: string;
    /**
     * The warnings and notes about it, shown in the same way. Not their texts, which have the name
     * of a folder twice: browsers drop a cookie of more than 4 kB.
     */
    notices: Notice[];
  }
}

declare module "fastify" {
  interface FastifyContextConfig {
    /**
     * Who may use a route. Left out: only the logged-in administrator.
     * "guest": only those who are not logged in. "setup": everyone, but
     * only in setup mode. "public": everyone, without a session.
     */
    access?: "guest" | "setup" | "public";
    /**
     * false: the request does not count as use, so the idle time goes on. For requests the page
     * makes by itself, such as the status refresh.
     */
    touch?: false;
  }
  interface FastifyRequest {
    /** The content of admin.json when the request comes from the logged-in administrator. */
    admin: Admin | null;
  }
}

interface SessionOptions {
  settings: Settings;
  setup: SetupMode;
  key: Buffer;
}

/** Adds sessions, the login check on every route, and the CSRF check on every form. */
export async function addSessions(app: FastifyInstance, options: SessionOptions): Promise<void> {
  const { sessionIdleMinutes, sessionMaxMinutes } = options.settings;
  await app.register(secureSession, {
    key: options.key,
    // Cookies are shared between all ports of a host, so the name must not be a common one.
    cookieName: "sambadrome-session",
    expiry: sessionIdleMinutes * 60,
    cookie: { path: "/", httpOnly: true, sameSite: "strict" },
  });
  await app.register(csrfProtection, { sessionPlugin: "@fastify/secure-session" });
  app.decorateRequest("admin", null);

  const isLoggedIn = (request: FastifyRequest, admin: Admin): boolean => {
    const login = request.session.get("login");
    return login?.id === admin.sessionId && Date.now() - login.at < sessionMaxMinutes * 60_000;
  };

  // Also runs for unknown addresses, so that they tell a visitor nothing.
  app.addHook("onRequest", async (request, reply) => {
    const { access } = request.routeOptions.config ?? {};
    if (access === "public") return;
    request.session.options({ secure: request.protocol === "https" });
    let admin: Admin | undefined;
    try {
      admin = await options.setup.check();
    } catch {
      return reply.code(503).page("closed");
    }
    if (admin === undefined) {
      if (access !== "setup") return sendTo("/setup", request, reply);
      request.session.touch();
    } else if (isLoggedIn(request, admin)) {
      request.admin = admin;
      // Sends a new cookie, which starts the idle time over.
      if (request.routeOptions.config?.touch !== false) request.session.touch();
      if (access === "guest") return reply.redirect("/", 303);
      if (access === "setup") return reply.code(404).page("not-found");
    } else if (access === "guest") {
      // A visitor has a session too. It holds the CSRF secret of the form.
      request.session.touch();
    } else {
      return sendTo("/login", request, reply);
    }
  });

  app.addHook("preHandler", (request, reply, done) => {
    if (request.method === "GET" || request.method === "HEAD") return done();
    app.csrfProtection(request, reply, done);
  });
}

export function logIn(request: FastifyRequest, admin: Admin): void {
  // Drops everything from before the login, also the CSRF secret.
  request.session.regenerate();
  request.session.set("login", { id: admin.sessionId, at: Date.now() });
}

function sendTo(url: string, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  // htmx would put the new page into a part of the page it came from.
  if (request.headers["hx-request"]) return reply.code(401).header("hx-redirect", url).send();
  return reply.redirect(url, 303);
}
