import { lstat } from "node:fs/promises";
import { join, sep } from "node:path";
import {
  type AccessLevel,
  accessLevelSchema,
  commentSchema,
  DEFAULT_STORAGE,
  folderProblem,
  isTimeMachine,
  type Share,
  sameName,
  shareFolder,
  shareFoldersOverlap,
  shareNameSchema,
  sharePathSchema,
  storageFolder,
  storageOf,
  typedLimitSchema,
} from "../config/schema.ts";
import { messageOf, parseField, ServiceError } from "../errors.ts";
import type { Notice } from "./notices.ts";
import { chooseStorage, listStorages, realFolder, storageProblem } from "./storages.ts";
import { otherFilesWarning, spaceWarning } from "./time-machine.ts";
import {
  type BasedOn,
  disconnect,
  getShare,
  getUser,
  loadForChange,
  MAX_WARNING,
  type ServiceContext,
  saveAndApply,
} from "./transaction.ts";

const parseComment = (value: string) => parseField(commentSchema, "comment", "the comment", value);
const parseLimit = (value: string) =>
  parseField(typedLimitSchema, "timeMachineGB", "the limit", value);

const readOnlyTimeMachine = () =>
  new ServiceError("invalid", "a Time Machine share cannot be read-only", { field: "readOnly" });

/** The folder as a notice names it. The storage is only set when the share has the field. */
const noticeFolder = ({ storage }: Share, path: string): { path: string; storage?: string } =>
  storage === undefined ? { path } : { path, storage };

export async function addShare(
  ctx: ServiceContext,
  input: BasedOn & {
    name: string;
    path?: string;
    /** The storage of the folder. It can be left out when there is only one. */
    storage?: string;
    comment?: string;
    browseable?: boolean;
    readOnly?: boolean;
    /** The limit in GB as it was typed. Given, the share is a Time Machine share. */
    timeMachineGB?: string;
  },
): Promise<Notice[]> {
  const name = parseField(shareNameSchema, "name", "the share name", input.name);
  const storage = chooseStorage(ctx.storages, input.storage);
  const share: Share = {
    name,
    path: parseField(sharePathSchema, "path", "the folder", input.path ?? name),
    comment: parseComment(input.comment ?? ""),
    browseable: input.browseable ?? true,
    readOnly: input.readOnly ?? false,
    access: [],
  };
  if (storage !== DEFAULT_STORAGE) share.storage = storage;
  if (input.timeMachineGB !== undefined) {
    // Only set when there is one: a field that is undefined counts as a change.
    share.timeMachineGB = parseLimit(input.timeMachineGB);
    if (share.readOnly) throw readOnlyTimeMachine();
  }
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const existing = config.shares.find((other) => sameName(other.name, name));
    if (existing !== undefined) {
      throw new ServiceError("conflict", `the share '${existing.name}' already exists`, {
        field: "name",
      });
    }
    const problem = folderProblem(share, config.shares);
    if (problem !== undefined) {
      throw new ServiceError("conflict", `the folder ${problem}`, { field: "path" });
    }
    const states = await listStorages(ctx, config);
    const state = states.find((candidate) => candidate.name === storage);
    // A new folder would be on the system disk, and be hidden when the disk is mounted again.
    if (state?.state === "empty") {
      throw new ServiceError("conflict", storageProblem(state) ?? "");
    }
    const folder = await ctx.smbctl.shareMkdir(storageOf(share), share.path);
    const next = structuredClone(config);
    next.shares.push(share);
    const notices = await saveAndApply(ctx, config, next);
    const owned = folder.uid === ctx.owner.uid && folder.gid === ctx.owner.gid;
    if (!owned || !folder.usable) {
      notices.push({
        level: "warning",
        code: "folder-not-owned",
        ...noticeFolder(share, share.path),
        folder,
        owner: ctx.owner,
      });
    }
    notices.push(...(await spaceWarning(ctx, share)), ...(await otherFilesWarning(ctx, share)));
    return notices;
  });
}

export async function editShare(
  ctx: ServiceContext,
  input: BasedOn & {
    name: string;
    comment?: string;
    browseable?: boolean;
    readOnly?: boolean;
    /** A new limit in GB as it was typed, for a Time Machine share with or without one. */
    timeMachineGB?: string;
  },
): Promise<Notice[]> {
  const comment = input.comment === undefined ? undefined : parseComment(input.comment);
  const limit = input.timeMachineGB === undefined ? undefined : parseLimit(input.timeMachineGB);
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const share = getShare(next, input.name);
    if (limit !== undefined && !isTimeMachine(share)) {
      throw new ServiceError(
        "invalid",
        `'${share.name}' is not a Time Machine share, and an existing share cannot become one. Create a new share for Time Machine`,
        { field: "timeMachineGB" },
      );
    }
    if (input.readOnly === true && isTimeMachine(share)) throw readOnlyTimeMachine();
    const wasReadOnly = share.readOnly;
    const newLimit = limit !== undefined && limit !== share.timeMachineGB;
    if (limit !== undefined) {
      share.timeMachineGB = limit;
      // With a limit, the limit alone says that Time Machine is on.
      delete share.timeMachine;
    }
    share.comment = comment ?? share.comment;
    share.browseable = input.browseable ?? share.browseable;
    share.readOnly = input.readOnly ?? share.readOnly;
    const applied = await saveAndApply(ctx, config, next);
    if (share.readOnly && !wasReadOnly) {
      const failed = await disconnect("share", share.name, () =>
        ctx.smbctl.shareDisconnect(share.name),
      );
      return [...applied, ...failed];
    }
    if (wasReadOnly && !share.readOnly && share.access.some((entry) => entry.level === "rw")) {
      return [...applied, { level: "note", code: "access-after-reconnect", share: share.name }];
    }
    // A Time Machine share is never read-only, so this does not hide one of the above.
    if (newLimit) {
      const note: Notice = { level: "note", code: "limit-after-reconnect", share: share.name };
      return [...applied, note, ...(await spaceWarning(ctx, share))];
    }
    return applied;
  });
}

/**
 * Why the files of a share cannot be deleted, as far as it can be known before anything changes.
 * smbctl checks the same again, and more. "others" are the other shares.
 */
export async function deletionProblem(
  ctx: ServiceContext,
  share: Share,
  others: readonly Share[],
): Promise<string | undefined> {
  // First: the folder seems not to exist, but the files are on the disk that is missing.
  const states = await listStorages(ctx, { shares: [share, ...others] });
  const storage = states.find((candidate) => candidate.name === storageOf(share));
  if (storage?.state === "empty") {
    return `the disk of the storage '${storage.name}' is probably not mounted on the host`;
  }
  const folder = shareFolder(share);
  const other = others.find((candidate) => shareFoldersOverlap(share, candidate));
  if (other !== undefined) {
    return `the share '${other.name}' uses ${shareFolder(other)}, which is the folder ${folder}, or inside or above it`;
  }
  if (share.path.includes("  ")) {
    return `the folder ${folder} has several spaces in a row, which Samba reads as one`;
  }
  const root = realFolder(ctx.storages, { ...share, path: "" });
  if (root === undefined) return `nothing is mounted at ${storageFolder(storageOf(share))} now`;
  const real = join(root, share.path);
  const mounts = await ctx.mountPoints().catch(() => []);
  if (mounts.some((point) => point === real || point.startsWith(`${real}${sep}`))) {
    return `${folder} is a mount point, or has one below it`;
  }
  let current = root;
  for (const part of share.path.split("/")) {
    current = join(current, part);
    // A folder that does not exist, or that cannot be looked at here, is left to smbctl.
    const found = await lstat(current).catch(() => undefined);
    if (found === undefined) return undefined;
    if (!found.isDirectory()) return `a part of ${folder} is a link or not a folder`;
  }
  return undefined;
}

export type FilesOutcome = "deleted" | "kept" | "partly";

/** What the CLI and the web UI say about a share that was deleted. */
export function deletedMessage(name: string, files: FilesOutcome): string {
  const said = {
    deleted: `Share '${name}' was deleted, and so were its files.`,
    kept: `Share '${name}' was deleted. Its files are kept.`,
    partly: `Share '${name}' was deleted, but not all of its files.`,
  };
  return said[files];
}

/** What happened to the files of a share that was deleted with its files. */
export function filesOutcome(notices: readonly Notice[]): FilesOutcome {
  if (notices.some((notice) => notice.code === "files-left")) return "partly";
  return notices.some((notice) => notice.code === "files-kept") ? "kept" : "deleted";
}

const reasonOf = (error: unknown): string => messageOf(error).slice(0, MAX_WARNING);

/**
 * Deletes the share. Its folder and files are kept, unless deleteFiles is given. A warning with the
 * code "files-kept" or "files-left" then says that not everything was deleted.
 *
 * beforePurge runs when the folder has been set aside, before the slow deletion, and must not
 * throw. It is where the deletion is recorded: the process can be killed while it deletes.
 */
export async function deleteShare(
  ctx: ServiceContext,
  input: BasedOn & { name: string; deleteFiles?: boolean; beforePurge?: () => Promise<void> },
): Promise<Notice[]> {
  const { notices, setAside, share } = await ctx.lock.run(
    async (): Promise<{ notices: Notice[]; setAside?: string; share?: Share }> => {
      const config = await loadForChange(ctx, input);
      const share = getShare(config, input.name);
      const { name, path } = share;
      const next = structuredClone(config);
      next.shares = next.shares.filter((other) => other.name !== name);
      if (input.deleteFiles) {
        const why = await deletionProblem(ctx, share, next.shares);
        if (why !== undefined) {
          throw new ServiceError(
            "conflict",
            `${why}, so the files of '${share.name}' cannot be deleted. Nothing was changed. The share can be deleted without its files`,
          );
        }
      }
      const applied = await saveAndApply(ctx, config, next);
      const failed = await disconnect("share", name, () => ctx.smbctl.shareDisconnect(name));
      const notices = [...applied, ...failed];
      if (!input.deleteFiles) return { notices };
      const kept = (reason: string): Notice => ({
        level: "warning",
        code: "files-kept",
        ...noticeFolder(share, path),
        reason,
      });
      // A client that is still connected could still be writing.
      if (failed.length > 0) {
        return { notices: [...notices, kept("a client could not be disconnected")] };
      }
      try {
        return { notices, setAside: await ctx.smbctl.shareSetAside(storageOf(share), path), share };
      } catch (error) {
        return { notices: [...notices, kept(reasonOf(error))] };
      }
    },
  );
  if (setAside === undefined || share === undefined) return notices;
  await input.beforePurge?.();
  // Outside the lock: a large folder takes long, and others only wait a few seconds for the lock.
  try {
    await ctx.smbctl.sharePurge(storageOf(share), setAside);
  } catch (error) {
    const left = noticeFolder(share, setAside);
    notices.push({ level: "warning", code: "files-left", ...left, reason: reasonOf(error) });
  }
  return notices;
}

export async function grantAccess(
  ctx: ServiceContext,
  input: BasedOn & { share: string; user: string; level: AccessLevel },
): Promise<Notice[]> {
  const level = parseField(accessLevelSchema, "level", "the access level", input.level);
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const share = getShare(next, input.share);
    const user = getUser(next, input.user);
    const entry = share.access.find((candidate) => candidate.user === user.name);
    const before = entry?.level;
    if (entry === undefined) share.access.push({ user: user.name, level });
    else entry.level = level;
    const applied = await saveAndApply(ctx, config, next);
    if (before === "rw" && level === "r") {
      const failed = await disconnect("user", user.name, () =>
        ctx.smbctl.userDisconnect(user.name),
      );
      return [...applied, ...failed];
    }
    if (before === "r" && level === "rw" && !share.readOnly) {
      return [...applied, { level: "note", code: "access-after-reconnect", share: share.name }];
    }
    return applied;
  });
}

export async function revokeAccess(
  ctx: ServiceContext,
  input: BasedOn & { share: string; user: string },
): Promise<Notice[]> {
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const share = getShare(next, input.share);
    const user = getUser(next, input.user);
    const hadAccess = share.access.some((entry) => entry.user === user.name);
    share.access = share.access.filter((entry) => entry.user !== user.name);
    const applied = await saveAndApply(ctx, config, next);
    if (!hadAccess) return applied;
    const failed = await disconnect("user", user.name, () => ctx.smbctl.userDisconnect(user.name));
    return [...applied, ...failed];
  });
}
