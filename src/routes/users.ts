import type { FastifyInstance } from "fastify";
import type { Config } from "../config/schema.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import { addUser } from "../samba/users.ts";
import { makeChange } from "./changes.ts";
import { formValue, repeatedPassword } from "./forms.ts";

/** How many shares the user has access to. */
function shareCount(config: Config, user: string): number {
  return config.shares.filter((share) => share.access.some((entry) => entry.user === user)).length;
}

export function userRoutes(app: FastifyInstance, service: ServiceContext): void {
  app.get("/users", async (_request, reply) => {
    const config = await service.store.load();
    const users = config.users.map(({ name, enabled }) => ({
      name,
      enabled,
      shares: shareCount(config, name),
    }));
    return reply.page("users", { users });
  });

  // A user name cannot start with "_", so this is never the page of a user.
  app.get("/users/_new", async (_request, reply) => {
    const { revision } = await service.store.load();
    return reply.page("user-new", { revision });
  });

  app.post("/users", (request, reply) => {
    const name = formValue(request, "name");
    return makeChange(request, reply, service, {
      run: async (revision) =>
        addUser(service, { name, password: repeatedPassword(request), revision }),
      done: `User '${name}' was created.`,
      next: "/users",
      form: { url: "/users/_new", view: "user-new", data: () => ({ name }) },
    });
  });
}
