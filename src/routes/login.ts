import type { FastifyInstance } from "fastify";
import type { AdminStore } from "../auth/admin-store.ts";
import type { Attempts } from "../auth/attempts.ts";
import { verifyPassword } from "../auth/password-hash.ts";
import { logIn } from "../auth/session.ts";
import { formValue, tooManyAttempts } from "./forms.ts";

export function loginRoutes(
  app: FastifyInstance,
  options: { admin: AdminStore; attempts: Attempts },
): void {
  const { attempts } = options;
  const guest = { config: { access: "guest" } } as const;

  app.get("/login", guest, (_request, reply) => reply.page("login"));

  app.post("/login", guest, async (request, reply) => {
    const admin = await options.admin.load();
    // Only undefined when reset-admin has just run.
    if (admin === undefined) return reply.redirect("/", 303);
    const wait = await attempts.take(request);
    if (wait > 0) return tooManyAttempts(reply, "login", wait);
    if (!(await verifyPassword(formValue(request, "password"), admin.passwordHash))) {
      request.log.warn("login refused: wrong password");
      return reply.code(401).page("login", { errors: { password: "The password is wrong." } });
    }
    await attempts.giveBack(request);
    logIn(request, admin);
    request.log.info("login");
    return reply.redirect("/", 303);
  });

  app.post("/logout", async (request, reply) => {
    request.session.delete();
    return reply.redirect("/login", 303);
  });
}
