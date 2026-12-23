import {
  type AccessLevel,
  accessLevelSchema,
  commentSchema,
  folderProblem,
  type Share,
  sameName,
  shareNameSchema,
  sharePathSchema,
  typedLimitSchema,
} from "../config/schema.ts";
import { parseField, ServiceError } from "../errors.ts";
import type { Notice } from "./notices.ts";
import { otherFilesWarning, spaceWarning } from "./time-machine.ts";
import {
  type BasedOn,
  disconnect,
  getShare,
  getUser,
  loadForChange,
  type ServiceContext,
  saveAndApply,
} from "./transaction.ts";

const parseComment = (value: string) => parseField(commentSchema, "comment", "the comment", value);
const parseLimit = (value: string) =>
  parseField(typedLimitSchema, "timeMachineGB", "the limit", value);

const readOnlyTimeMachine = () =>
  new ServiceError("invalid", "a Time Machine share cannot be read-only", { field: "readOnly" });

export async function addShare(
  ctx: ServiceContext,
  input: BasedOn & {
    name: string;
    path?: string;
    comment?: string;
    browseable?: boolean;
    readOnly?: boolean;
    /** The limit in GB as it was typed. Given, the share is a Time Machine share. */
    timeMachineGB?: string;
  },
): Promise<Notice[]> {
  const name = parseField(shareNameSchema, "name", "the share name", input.name);
  const share: Share = {
    name,
    path: parseField(sharePathSchema, "path", "the folder", input.path ?? name),
    comment: parseComment(input.comment ?? ""),
    browseable: input.browseable ?? true,
    readOnly: input.readOnly ?? false,
    access: [],
  };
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
    const folder = await ctx.smbctl.shareMkdir(share.path);
    const next = structuredClone(config);
    next.shares.push(share);
    const notices = await saveAndApply(ctx, config, next);
    const owned = folder.uid === ctx.owner.uid && folder.gid === ctx.owner.gid;
    if (!owned || !folder.usable) {
      const { path } = share;
      notices.push({ level: "warning", code: "folder-not-owned", path, folder, owner: ctx.owner });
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
    /** A new limit in GB as it was typed, for a Time Machine share. */
    timeMachineGB?: string;
  },
): Promise<Notice[]> {
  const comment = input.comment === undefined ? undefined : parseComment(input.comment);
  const limit = input.timeMachineGB === undefined ? undefined : parseLimit(input.timeMachineGB);
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const share = getShare(next, input.name);
    if (limit !== undefined && share.timeMachineGB === undefined) {
      throw new ServiceError(
        "invalid",
        `'${share.name}' is not a Time Machine share, and an existing share cannot become one. Create a new share for Time Machine`,
        { field: "timeMachineGB" },
      );
    }
    if (input.readOnly === true && share.timeMachineGB !== undefined) throw readOnlyTimeMachine();
    const wasReadOnly = share.readOnly;
    const newLimit = limit !== undefined && limit !== share.timeMachineGB;
    if (limit !== undefined) share.timeMachineGB = limit;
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

/** Deletes the share. Its folder and files are kept. */
export async function deleteShare(
  ctx: ServiceContext,
  input: BasedOn & { name: string },
): Promise<Notice[]> {
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const { name } = getShare(config, input.name);
    const next = structuredClone(config);
    next.shares = next.shares.filter((share) => share.name !== name);
    const applied = await saveAndApply(ctx, config, next);
    return [
      ...applied,
      ...(await disconnect("share", name, () => ctx.smbctl.shareDisconnect(name))),
    ];
  });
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
