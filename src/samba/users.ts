import { sameName, userNameSchema } from "../config/schema.ts";
import { messageOf, parseField, ServiceError } from "../errors.ts";
import type { Notice } from "./notices.ts";
import { checkPassword } from "./password.ts";
import {
  type BasedOn,
  disconnect,
  getUser,
  loadForChange,
  type ServiceContext,
  saveAndApply,
  undoOnError,
} from "./transaction.ts";

const SHORT_PASSWORD: Notice = { level: "warning", code: "short-password" };

export async function addUser(
  ctx: ServiceContext,
  input: BasedOn & { name: string; password: string },
): Promise<Notice[]> {
  const name = parseField(userNameSchema, "name", "the user name", input.name);
  const { short } = checkPassword(input.password);
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const existing = config.users.find((user) => sameName(user.name, name));
    if (existing !== undefined) {
      throw new ServiceError("conflict", `the user '${existing.name}' already exists`, {
        field: "name",
      });
    }
    const next = structuredClone(config);
    next.users.push({ name, enabled: true, createdAt: new Date().toISOString() });
    next.revision = config.revision + 1;
    await ctx.smbctl.userAdd(name, input.password);
    await undoOnError(
      () => ctx.store.save(next),
      () => ctx.smbctl.userDel(name),
    );
    return short ? [SHORT_PASSWORD] : [];
  });
}

export async function changePassword(
  ctx: ServiceContext,
  input: BasedOn & { name: string; password: string },
): Promise<Notice[]> {
  const { short } = checkPassword(input.password);
  return ctx.lock.run(async () => {
    const user = getUser(await loadForChange(ctx, input), input.name);
    await ctx.smbctl.userPasswd(user.name, input.password);
    if (!user.enabled) {
      // Setting a password always enables the Samba account.
      try {
        await ctx.smbctl.userDisable(user.name);
      } catch (error) {
        throw new ServiceError(
          "failed",
          `the password of '${user.name}' was changed, but the user could not be disabled again and may be able to log in. Disable the user again (${messageOf(error)})`,
          { cause: error },
        );
      }
    }
    const notices = short ? [SHORT_PASSWORD] : [];
    return [
      ...notices,
      ...(await disconnect("user", user.name, () => ctx.smbctl.userDisconnect(user.name))),
    ];
  });
}

export async function setUserEnabled(
  ctx: ServiceContext,
  input: BasedOn & { name: string; enabled: boolean },
): Promise<Notice[]> {
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const next = structuredClone(config);
    const user = getUser(next, input.name);
    const set = (enabled: boolean) =>
      enabled ? ctx.smbctl.userEnable(user.name) : ctx.smbctl.userDisable(user.name);
    // Always sent to Samba, so that running the command again repairs a half-finished change.
    await set(input.enabled);
    if (user.enabled !== input.enabled) {
      user.enabled = input.enabled;
      next.revision = config.revision + 1;
      await undoOnError(
        () => ctx.store.save(next),
        () => set(!input.enabled),
      );
    }
    if (input.enabled) return [];
    return disconnect("user", user.name, () => ctx.smbctl.userDisconnect(user.name));
  });
}

/** Deletes the user, also from every share, together with the Samba password. */
export async function deleteUser(
  ctx: ServiceContext,
  input: BasedOn & { name: string },
): Promise<Notice[]> {
  return ctx.lock.run(async () => {
    const config = await loadForChange(ctx, input);
    const { name } = getUser(config, input.name);
    const next = structuredClone(config);
    next.users = next.users.filter((user) => user.name !== name);
    for (const share of next.shares) {
      share.access = share.access.filter((entry) => entry.user !== name);
    }
    const applied = await saveAndApply(ctx, config, next);
    let disconnected: boolean;
    try {
      disconnected = await undoOnError(
        () => ctx.smbctl.userDel(name),
        () => saveAndApply(ctx, next, config),
      );
    } catch (error) {
      // From undoOnError: the user is already gone from config.json, so deleting again is no help.
      if (error instanceof ServiceError) {
        throw new ServiceError(
          "failed",
          `the user '${name}' could not be deleted completely: ${error.message}`,
          { cause: error },
        );
      }
      throw new ServiceError(
        "failed",
        `the user '${name}' could not be deleted: ${messageOf(error)}. The password may already be gone. Delete the user again`,
        { cause: error },
      );
    }
    return [...applied, ...(await disconnect("user", name, async () => disconnected))];
  });
}
