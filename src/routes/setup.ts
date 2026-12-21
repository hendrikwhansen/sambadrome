import type { FastifyInstance } from "fastify";
import { auditRequest } from "../audit/record.ts";
import type { Attempts } from "../auth/attempts.ts";
import { logIn } from "../auth/session.ts";
import type { SetupMode } from "../auth/setup-mode.ts";
import { formValue, newPasswordErrors, tooManyAttempts } from "./forms.ts";

export function setupRoutes(
  app: FastifyInstance,
  options: { setup: SetupMode; attempts: Attempts },
): void {
  const { attempts } = options;
  const setup = { config: { access: "setup" } } as const;

  app.get("/setup", setup, (_request, reply) => reply.page("setup"));

  app.post("/setup", setup, async (request, reply) => {
    const token = formValue(request, "token");
    const errors = newPasswordErrors(request);
    if (errors !== undefined) return reply.code(422).page("setup", { token, errors });
    const wait = await attempts.take(request);
    if (wait > 0) return tooManyAttempts(reply, "setup", wait);
    let admin: Awaited<ReturnType<SetupMode["claim"]>>;
    try {
      admin = await options.setup.claim(token, formValue(request, "password"));
    } catch (error) {
      // The token was right or not needed, so this is not a wrong guess.
      await attempts.giveBack(request);
      throw error;
    }
    if (admin === undefined) {
      request.log.warn("setup refused: wrong token");
      await auditRequest(
        request,
        { action: "setup", target: "admin" },
        { error: "wrong setup token" },
      );
      return reply.code(401).page("setup", {
        errors: { token: "The setup token is wrong. Use the newest one in the log." },
      });
    }
    await attempts.giveBack(request);
    logIn(request, admin);
    request.log.info("setup completed");
    const warning = await auditRequest(request, { action: "setup", target: "admin" });
    if (warning) request.session.set("notices", [warning]);
    return reply.redirect("/", 303);
  });
}
