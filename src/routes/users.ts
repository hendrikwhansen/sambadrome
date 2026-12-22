import type { FastifyInstance } from "fastify";
import type { Config } from "../config/schema.ts";
import { getUser, type ServiceContext } from "../samba/transaction.ts";
import { addUser, changePassword, deleteUser, setUserEnabled } from "../samba/users.ts";
import { makeChange } from "./changes.ts";
import { formValue, repeatedPassword } from "./forms.ts";

interface NameParams {
  Params: { name: string };
}

/** What user.eta and user-delete.eta show. Throws "not-found" when the user does not exist. */
function userData(config: Config, name: string) {
  const user = getUser(config, name);
  const access = config.shares.flatMap((share) =>
    share.access
      .filter((entry) => entry.user === user.name)
      .map(({ level }) => ({ share: share.name, level, readOnly: share.readOnly })),
  );
  return { user, access };
}

export function userRoutes(app: FastifyInstance, service: ServiceContext): void {
  app.get("/users", async (_request, reply) => {
    const config = await service.store.load();
    const users = config.users.map(({ name, enabled }) => ({
      name,
      enabled,
      shares: userData(config, name).access.map((entry) => entry.share),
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
      audit: { action: "user.add", target: name },
      run: async (revision) =>
        addUser(service, { name, password: repeatedPassword(request), revision }),
      done: `User '${name}' was created.`,
      next: "/users",
      form: { url: "/users/_new", view: "user-new", data: () => ({ name }) },
    });
  });

  app.get<NameParams>("/users/:name", async (request, reply) => {
    const config = await service.store.load();
    const data = userData(config, request.params.name);
    return reply.page("user", { ...data, revision: config.revision });
  });

  /** The forms on the page of a user come back to it. */
  const userPage = (name: string) => ({
    next: `/users/${name}`,
    form: {
      url: `/users/${name}`,
      view: "user",
      data: (config: Config) => userData(config, name),
    },
  });

  app.post<NameParams>("/users/:name/password", (request, reply) => {
    const { name } = request.params;
    return makeChange(request, reply, service, {
      audit: { action: "user.passwd", target: name },
      run: async (revision) =>
        changePassword(service, { name, password: repeatedPassword(request), revision }),
      done: `The password of '${name}' was changed.`,
      ...userPage(name),
    });
  });

  for (const enabled of [true, false]) {
    app.post<NameParams>(`/users/:name/${enabled ? "enable" : "disable"}`, (request, reply) => {
      const { name } = request.params;
      return makeChange(request, reply, service, {
        audit: { action: enabled ? "user.enable" : "user.disable", target: name },
        run: (revision) => setUserEnabled(service, { name, enabled, revision }),
        done: `User '${name}' is ${enabled ? "enabled" : "disabled"}.`,
        ...userPage(name),
      });
    });
  }

  app.get<NameParams>("/users/:name/delete", async (request, reply) => {
    const config = await service.store.load();
    const data = userData(config, request.params.name);
    return reply.page("user-delete", { ...data, revision: config.revision });
  });

  app.post<NameParams>("/users/:name/delete", (request, reply) => {
    const { name } = request.params;
    return makeChange(request, reply, service, {
      audit: { action: "user.del", target: name },
      run: (revision) => deleteUser(service, { name, revision }),
      done: `User '${name}' was deleted.`,
      next: "/users",
      form: {
        url: `/users/${name}/delete`,
        view: "user-delete",
        data: (config) => userData(config, name),
      },
    });
  });
}
