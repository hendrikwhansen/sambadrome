import type { FastifyInstance, FastifyRequest } from "fastify";
import { addShare } from "../samba/shares.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import { makeChange } from "./changes.ts";
import { formValue } from "./forms.ts";

/** The fields of share-fields.eta. A checkbox is only sent when it is checked. */
function shareFields(request: FastifyRequest) {
  return {
    comment: formValue(request, "comment"),
    hidden: formValue(request, "hidden") !== "",
    readOnly: formValue(request, "readOnly") !== "",
  };
}

export function shareRoutes(app: FastifyInstance, service: ServiceContext): void {
  app.get("/shares", async (_request, reply) => {
    const { shares } = await service.store.load();
    return reply.page("shares", { shares });
  });

  // A share name cannot start with "_", so this is never the page of a share.
  app.get("/shares/_new", async (_request, reply) => {
    const { revision } = await service.store.load();
    return reply.page("share-new", { revision });
  });

  app.post("/shares", (request, reply) => {
    const name = formValue(request, "name");
    const path = formValue(request, "path");
    const { comment, hidden, readOnly } = shareFields(request);
    return makeChange(request, reply, service, {
      run: (revision) =>
        addShare(service, {
          name,
          // Left empty, the folder gets the name of the share.
          path: path || undefined,
          comment,
          browseable: !hidden,
          readOnly,
          revision,
        }),
      done: `Share '${name}' was created.`,
      next: "/shares",
      form: {
        url: "/shares/_new",
        view: "share-new",
        data: () => ({ name, path, comment, hidden, readOnly }),
      },
    });
  });
}
