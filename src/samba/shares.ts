import {
  type AccessLevel,
  accessLevelSchema,
  commentSchema,
  type Share,
  sameName,
  shareNameSchema,
  sharePathSchema,
} from "../config/schema.ts";
import { parseField, ServiceError } from "../errors.ts";
import type { Notice } from "./notices.ts";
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

export async function addShare(
  ctx: ServiceContext,
  input: BasedOn & {
    name: string;
    path?: string;
    comment?: string;
    browseable?: boolean;
    readOnly?: boolean;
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
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const existing = config.shares.find((other) => sameName(other.name, name));
    if (existing !== undefined) {
      throw new ServiceError("conflict", `the share '${existing.name}' already exists`, {
        field: "name",
      });
    }
    const folder = await ctx.smbctl.shareMkdir(share.path);
    const next = structuredClone(config);
    next.shares.push(share);
    await saveAndApply(ctx, config, next);
    const owned = folder.uid === ctx.owner.uid && folder.gid === ctx.owner.gid;
    if (owned && folder.usable) return [];
    return [
      { level: "warning", code: "folder-not-owned", path: share.path, folder, owner: ctx.owner },
    ];
  });
}

export async function editShare(
  ctx: ServiceContext,
  input: BasedOn & { name: string; comment?: string; browseable?: boolean; readOnly?: boolean },
): Promise<Notice[]> {
  const comment = input.comment === undefined ? undefined : parseComment(input.comment);
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const share = getShare(next, input.name);
    const wasReadOnly = share.readOnly;
    share.comment = comment ?? share.comment;
    share.browseable = input.browseable ?? share.browseable;
    share.readOnly = input.readOnly ?? share.readOnly;
    await saveAndApply(ctx, config, next);
    if (share.readOnly && !wasReadOnly) {
      return disconnect("share", share.name, () => ctx.smbctl.shareDisconnect(share.name));
    }
    if (wasReadOnly && !share.readOnly && share.access.some((entry) => entry.level === "rw")) {
      return [{ level: "note", code: "access-after-reconnect", share: share.name }];
    }
    return [];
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
    await saveAndApply(ctx, config, next);
    return disconnect("share", name, () => ctx.smbctl.shareDisconnect(name));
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
    await saveAndApply(ctx, config, next);
    if (before === "rw" && level === "r") {
      return disconnect("user", user.name, () => ctx.smbctl.userDisconnect(user.name));
    }
    if (before === "r" && level === "rw" && !share.readOnly) {
      return [{ level: "note", code: "access-after-reconnect", share: share.name }];
    }
    return [];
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
    await saveAndApply(ctx, config, next);
    if (!hadAccess) return [];
    return disconnect("user", user.name, () => ctx.smbctl.userDisconnect(user.name));
  });
}
