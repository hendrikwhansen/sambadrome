import type { FastifyInstance } from "fastify";
import { auditRequest } from "../audit/record.ts";
import type { AdminStore } from "../auth/admin-store.ts";
import type { Attempts } from "../auth/attempts.ts";
import { verifyPassword } from "../auth/password-hash.ts";
import { logIn } from "../auth/session.ts";
import { formValue, newPasswordErrors, tooManyAttempts } from "./forms.ts";

export function accountRoutes(
  app: FastifyInstance,
  options: { admin: AdminStore; attempts: Attempts },
): void {
  const { attempts } = options;

  app.get("/account", (_request, reply) => reply.page("account"));

  app.post("/account", async (request, reply) => {
    const current = request.admin;
    // The login check has already refused everyone else. This is for the type.
    if (current === null) return reply.redirect("/login", 303);
    const errors = newPasswordErrors(request);
    if (errors !== undefined) return reply.code(422).page("account", { errors });
    const wait = await attempts.take(request, { loggedIn: true });
    if (wait > 0) return tooManyAttempts(reply, "account", wait);
    if (!(await verifyPassword(formValue(request, "current"), current.passwordHash))) {
      request.log.warn("password change refused: wrong current password");
      const warning = await auditRequest(
        request,
        { action: "admin.passwd", target: "admin" },
        { error: "wrong current password" },
      );
      if (warning) request.session.set("notices", [warning]);
      return reply.code(401).page("account", { errors: { current: "The password is wrong." } });
    }
    await attempts.giveBack(request);
    // The other browsers have the old session ID and are logged out. This one gets the new one.
    logIn(request, await options.admin.changePassword(current, formValue(request, "password")));
    request.session.set("notice", "The password was changed. Everyone else was logged out.");
    request.log.info("admin password changed");
    const warning = await auditRequest(request, { action: "admin.passwd", target: "admin" });
    if (warning) request.session.set("notices", [warning]);
    return reply.redirect("/account", 303);
  });
}
