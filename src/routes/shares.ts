import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { auditRequest } from "../audit/record.ts";
import type { AccessLevel, Config } from "../config/schema.ts";
import { ServiceError } from "../errors.ts";
import { describeFolderSize, folderSize } from "../samba/folder-size.ts";
import type { Notice } from "../samba/notices.ts";
import {
  addShare,
  deletedMessage,
  deleteShare,
  deletionProblem,
  editShare,
  filesOutcome,
  grantAccess,
  revokeAccess,
} from "../samba/shares.ts";
import { notCounted } from "../samba/time-machine.ts";
import { getShare, getUser, type ServiceContext } from "../samba/transaction.ts";
import { makeChange } from "./changes.ts";
import { formValue, sentValue } from "./forms.ts";

interface NameParams {
  Params: { name: string };
}

/** What the pages of a share show. Throws "not-found" when the share does not exist. */
async function shareData(service: ServiceContext, config: Config, name: string) {
  const share = getShare(config, name);
  const access = share.access.map((entry) => ({
    ...entry,
    enabled: getUser(config, entry.user).enabled,
  }));
  const others = config.users
    .map((user) => user.name)
    .filter((user) => !share.access.some((entry) => entry.user === user));
  return { share, access, others, uncounted: await notCounted(service, share) };
}

/**
 * What the page that confirms a deletion shows. The files can be deleted when there is no "problem"
 * and the folder exists. The folder is only counted then.
 */
async function deleteData(service: ServiceContext, config: Config, name: string) {
  const share = getShare(config, name);
  const others = config.shares.filter((other) => other.name !== share.name);
  const problem = await deletionProblem(service, share, others);
  if (problem !== undefined) return { share, problem };
  const size = await folderSize(join(service.sharesDir, share.path));
  return { share, holds: describeFolderSize(size), missing: size.state === "missing" };
}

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
    const timeMachine = formValue(request, "timeMachine") !== "";
    // Without the check mark the field cannot be seen, so what is in it is ignored.
    const timeMachineGB = formValue(request, "timeMachineGB");
    return makeChange(request, reply, service, {
      audit: { action: "share.add", target: name },
      run: (revision) =>
        addShare(service, {
          name,
          // Left empty, the folder gets the name of the share.
          path: path || undefined,
          comment,
          browseable: !hidden,
          readOnly,
          timeMachineGB: timeMachine ? timeMachineGB : undefined,
          revision,
        }),
      done: `Share '${name}' was created.`,
      next: `/shares/${name}`,
      form: {
        url: "/shares/_new",
        view: "share-new",
        data: () => ({ name, path, comment, hidden, readOnly, timeMachine, timeMachineGB }),
      },
    });
  });

  app.get<NameParams>("/shares/:name", async (request, reply) => {
    const config = await service.store.load();
    const data = await shareData(service, config, request.params.name);
    return reply.page("share", { ...data, revision: config.revision });
  });

  /** The access list comes back to the page of the share. */
  const sharePage = (name: string) => ({
    next: `/shares/${name}`,
    form: {
      url: `/shares/${name}`,
      view: "share",
      data: (config: Config) => shareData(service, config, name),
    },
  });

  // Gives a user access, and also changes the level of one who has it.
  app.post<NameParams>("/shares/:name/access", (request, reply) => {
    const share = request.params.name;
    const user = formValue(request, "user");
    // The service layer refuses everything but "r" and "rw".
    const level = formValue(request, "level") as AccessLevel;
    return makeChange(request, reply, service, {
      audit: { action: "access.grant", target: `${share}/${user}`, level },
      run: (revision) => grantAccess(service, { share, user, level, revision }),
      done: `User '${user}' has ${level === "rw" ? "read/write" : "read"} access to '${share}'.`,
      ...sharePage(share),
    });
  });

  app.post<NameParams>("/shares/:name/access/remove", (request, reply) => {
    const share = request.params.name;
    const user = formValue(request, "user");
    return makeChange(request, reply, service, {
      audit: { action: "access.revoke", target: `${share}/${user}` },
      run: (revision) => revokeAccess(service, { share, user, revision }),
      done: `User '${user}' has no access to '${share}'.`,
      ...sharePage(share),
    });
  });

  app.get<NameParams>("/shares/:name/edit", async (request, reply) => {
    const config = await service.store.load();
    const share = getShare(config, request.params.name);
    const { comment, browseable, readOnly, timeMachineGB } = share;
    const fields = { comment, hidden: !browseable, readOnly, timeMachineGB };
    return reply.page("share-edit", { share, ...fields, revision: config.revision });
  });

  app.post<NameParams>("/shares/:name/edit", (request, reply) => {
    const { name } = request.params;
    const fields = shareFields(request);
    const { comment, hidden, readOnly } = fields;
    // Only a Time Machine share has the field. Sent empty, it is an error on the field.
    const timeMachineGB = sentValue(request, "timeMachineGB");
    return makeChange(request, reply, service, {
      audit: { action: "share.edit", target: name },
      run: (revision) =>
        editShare(service, {
          name,
          comment,
          browseable: !hidden,
          readOnly,
          timeMachineGB,
          revision,
        }),
      done: `Share '${name}' was changed.`,
      next: `/shares/${name}`,
      form: {
        url: `/shares/${name}/edit`,
        view: "share-edit",
        data: (config) => {
          const share = getShare(config, name);
          return { share, ...fields, timeMachineGB: timeMachineGB ?? share.timeMachineGB };
        },
      },
    });
  });

  app.get<NameParams>("/shares/:name/delete", async (request, reply) => {
    const config = await service.store.load();
    const data = await deleteData(service, config, request.params.name);
    // The box starts checked. After an error it is as it was sent.
    return reply.page("share-delete", { ...data, deleteFiles: true, revision: config.revision });
  });

  app.post<NameParams>("/shares/:name/delete", (request, reply) => {
    const { name } = request.params;
    const deleteFiles = formValue(request, "deleteFiles") !== "";
    // Only looked at with the box checked: without the check mark the field cannot be seen.
    const confirmName = formValue(request, "confirmName");
    const what = { action: "share.del", target: name } as const;
    const files = (notices: Notice[]) => (deleteFiles ? filesOutcome(notices) : "kept");

    async function run(revision: number): Promise<Notice[]> {
      if (deleteFiles) {
        const share = getShare(await service.store.load(), name);
        if (confirmName !== share.name) {
          throw new ServiceError(
            "invalid",
            `type '${share.name}' exactly as it is written here, or uncheck the box to keep the files. Nothing was deleted`,
            { field: "confirmName" },
          );
        }
      }
      let unwritten: Notice | undefined;
      // Written before the slow deletion: a stopped container would otherwise leave no line.
      const beforePurge = async () => {
        unwritten = await auditRequest(request, { ...what, files: "deleting" });
      };
      const notices = await deleteShare(service, { name, deleteFiles, beforePurge, revision });
      return unwritten ? [...notices, unwritten] : notices;
    }

    return makeChange(request, reply, service, {
      audit: what,
      made: (notices) => ({ files: files(notices) }),
      run,
      done: (notices) => deletedMessage(name, files(notices)),
      next: "/shares",
      form: {
        url: `/shares/${name}/delete`,
        view: "share-delete",
        data: async (config) => ({
          ...(await deleteData(service, config, name)),
          deleteFiles,
          confirmName,
        }),
      },
    });
  });
}
