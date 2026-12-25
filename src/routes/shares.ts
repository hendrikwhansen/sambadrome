import type { FastifyInstance, FastifyRequest } from "fastify";
import { auditRequest } from "../audit/record.ts";
import {
  type AccessLevel,
  type Config,
  isTimeMachine,
  shareFolder,
  storageOf,
} from "../config/schema.ts";
import { ServiceError } from "../errors.ts";
import { describeFolderSize, folderSize, formatBytes } from "../samba/folder-size.ts";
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
  type TimeMachineInput,
} from "../samba/shares.ts";
import { freeSpaceIn, listStorages, realFolder, storageProblem } from "../samba/storages.ts";
import { hasBackups, notCounted } from "../samba/time-machine.ts";
import { getShare, getUser, type ServiceContext } from "../samba/transaction.ts";
import { NO_STORAGE } from "../storage.ts";
import { makeChange } from "./changes.ts";
import { formValue, sentence } from "./forms.ts";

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
  // Only with the shares in its storage, so that no other disk is asked.
  const storage = storageOf(share);
  const shares = config.shares.filter((other) => storageOf(other) === storage);
  const state = (await listStorages(service, { shares })).find(({ name }) => name === storage);
  const problem = state && storageProblem(state);
  const unavailable = problem && sentence(problem);
  const uncounted = await notCounted(service, share);
  return {
    share,
    isTimeMachine: isTimeMachine(share),
    folder: shareFolder(share),
    access,
    others,
    unavailable,
    uncounted,
  };
}

/**
 * What the page that confirms a deletion shows. The files can be deleted when there is no "problem"
 * and the folder exists. The folder is only counted then.
 */
async function deleteData(service: ServiceContext, config: Config, name: string) {
  const share = getShare(config, name);
  const others = config.shares.filter((other) => other.name !== share.name);
  const problem = await deletionProblem(service, share, others);
  const folder = shareFolder(share);
  // A storage that is gone is one of the problems.
  const dir = service.storages.find((storage) => storage.name === storageOf(share))?.dir;
  const real = realFolder(service.storages, share);
  if (problem !== undefined || dir === undefined || real === undefined) {
    return { share, folder, problem };
  }
  const size = await folderSize(real);
  const missing = size.state === "missing";
  // Also without Time Machine: backups stay in the folder when it is turned off.
  const backups = !missing && (await hasBackups(dir, real));
  return { share, folder, holds: describeFolderSize(size), missing, backups };
}

/**
 * What the form for a new share shows about the storages: those that are mounted, each with its
 * free space or why it cannot be chosen. "closed" says why no share can be created at all.
 */
async function newShareData(service: ServiceContext, config: Config) {
  const mounted = (await listStorages(service, config)).filter(
    (storage) => storage.state !== "not-mounted",
  );
  // All at once, so that several slow disks do not each add a second.
  const storages = await Promise.all(
    mounted.map(async ({ name, folder, state, shares }) => {
      if (state === "empty") {
        const problem = `The disk is probably not mounted on the host, because the folders of all its shares are missing: ${shares.join(", ")}. Mount it and restart the container. If you deleted the folders yourself, delete the shares.`;
        return { name, folder, space: undefined, problem };
      }
      // With one storage there is no choice, so the free space is not shown.
      const free = mounted.length > 1 ? await freeSpaceIn(service, name) : undefined;
      const space = free === undefined ? "free space not known" : `${formatBytes(free)} free`;
      return { name, folder, space, problem: undefined };
    }),
  );
  let closed: string | undefined;
  if (mounted.length === 0) closed = sentence(NO_STORAGE);
  else if (mounted.every((storage) => storage.state === "empty")) {
    closed = mounted.map((storage) => sentence(storageProblem(storage) ?? "")).join("\n");
  }
  return { storages, closed };
}

/** The fields of share-fields.eta. A checkbox is only sent when it is checked. */
function shareFields(request: FastifyRequest) {
  return {
    comment: formValue(request, "comment"),
    hidden: formValue(request, "hidden") !== "",
    readOnly: formValue(request, "readOnly") !== "",
  };
}

/**
 * The fields of share-backup.eta. Without the check mark the limit cannot be seen, so what is in it
 * is ignored. Left empty, there is no limit. "shown" is what the form shows again after an error.
 */
function backupFields(request: FastifyRequest) {
  const shown = {
    timeMachine: formValue(request, "timeMachine") !== "",
    timeMachineGB: formValue(request, "timeMachineGB"),
  };
  const limitGB = shown.timeMachineGB;
  const on = limitGB.trim() === "" ? {} : { limitGB };
  const input: TimeMachineInput = shown.timeMachine ? on : false;
  return { input, shown };
}

export function shareRoutes(app: FastifyInstance, service: ServiceContext): void {
  app.get("/shares", async (_request, reply) => {
    const config = await service.store.load();
    const storages = await listStorages(service, config);
    const usable = new Set(
      storages.filter(({ state }) => state === "available").map(({ name }) => name),
    );
    const shares = config.shares.map((share) => ({
      ...share,
      folder: shareFolder(share),
      unavailable: !usable.has(storageOf(share)),
      isTimeMachine: isTimeMachine(share),
    }));
    return reply.page("shares", { shares });
  });

  // A share name cannot start with "_", so this is never the page of a share.
  app.get("/shares/_new", async (_request, reply) => {
    const config = await service.store.load();
    const data = await newShareData(service, config);
    return reply.page("share-new", { ...data, revision: config.revision });
  });

  app.post("/shares", (request, reply) => {
    const name = formValue(request, "name");
    const path = formValue(request, "path");
    // Only there when there are several storages.
    const storage = formValue(request, "storage");
    const { comment, hidden, readOnly } = shareFields(request);
    const backup = backupFields(request);
    return makeChange(request, reply, service, {
      audit: { action: "share.add", target: name },
      run: (revision) =>
        addShare(service, {
          name,
          // Left empty, the folder gets the name of the share.
          path: path || undefined,
          storage: storage || undefined,
          comment,
          browseable: !hidden,
          readOnly,
          timeMachine: backup.input,
          revision,
        }),
      done: `Share '${name}' was created.`,
      next: `/shares/${name}`,
      form: {
        url: "/shares/_new",
        view: "share-new",
        data: async (config) => ({
          ...(await newShareData(service, config)),
          name,
          storage,
          path,
          comment,
          hidden,
          readOnly,
          ...backup.shown,
        }),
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
    const timeMachine = isTimeMachine(share);
    const fields = { comment, hidden: !browseable, readOnly, timeMachine, timeMachineGB };
    return reply.page("share-edit", {
      share,
      isTimeMachine: timeMachine,
      folder: shareFolder(share),
      ...fields,
      revision: config.revision,
    });
  });

  app.post<NameParams>("/shares/:name/edit", (request, reply) => {
    const { name } = request.params;
    const fields = shareFields(request);
    const { comment, hidden, readOnly } = fields;
    const backup = backupFields(request);
    return makeChange(request, reply, service, {
      audit: { action: "share.edit", target: name },
      run: (revision) =>
        editShare(service, {
          name,
          comment,
          browseable: !hidden,
          readOnly,
          timeMachine: backup.input,
          revision,
        }),
      done: `Share '${name}' was changed.`,
      next: `/shares/${name}`,
      form: {
        url: `/shares/${name}/edit`,
        view: "share-edit",
        data: (config) => {
          const share = getShare(config, name);
          return {
            share,
            isTimeMachine: isTimeMachine(share),
            folder: shareFolder(share),
            ...fields,
            ...backup.shown,
          };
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
