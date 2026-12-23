import { isDeepStrictEqual } from "node:util";
import type { FileLock } from "../config/lock.ts";
import { type Config, type Share, sameName, type User } from "../config/schema.ts";
import type { ConfigStore } from "../config/store.ts";
import { messageOf, ServiceError } from "../errors.ts";
import type { Notice } from "./notices.ts";
import { renderSmbConf } from "./smb-conf.ts";
import type { Smbctl } from "./smbctl.ts";
import type { Storage } from "./storages.ts";

/** What the service functions need. The CLI and the web UI build one each. */
export interface ServiceContext {
  store: ConfigStore;
  smbctl: Smbctl;
  lock: FileLock;
  /** PUID and PGID, which own the files in the shares. */
  owner: { uid: number; gid: number };
  /** The only address smbd listens on. Undefined without LAN_IP: then it listens on all of them. */
  lanAddress: string | undefined;
  /** The storages that are mounted. */
  storages: readonly Storage[];
  /** The space on the disk of a folder that programs without root can still use. */
  freeBytes: (folder: string) => Promise<number>;
  /** The folders that something is mounted on. */
  mountPoints: () => Promise<string[]>;
  /**
   * Whether a folder in a storage is certainly not there. "dir" is the folder of the storage. An
   * error or no answer is not certain.
   */
  folderMissing: (dir: string, folder: string) => Promise<boolean>;
}

/** The revision a change is based on. Left out, the change is made whatever the revision is. */
export interface BasedOn {
  revision?: number;
}

/** Loads the configuration that a change starts from. Call it inside the lock. */
export async function loadForChange(ctx: ServiceContext, { revision }: BasedOn): Promise<Config> {
  const config = await ctx.store.load();
  if (revision !== undefined && revision !== config.revision) {
    throw new ServiceError(
      "stale",
      "the shares or users have been changed since this page was opened, so nothing was done",
    );
  }
  return config;
}

/** Notices are kept in the session cookie, which must stay small. */
export const MAX_WARNING = 300;

/**
 * Saves and applies a new configuration and gives `next` its new revision. If that fails, the
 * previous one stays in force. An unchanged one is also applied, so that running an interrupted
 * command again repairs it. Returns what smbctl warned about.
 */
export async function saveAndApply(
  ctx: ServiceContext,
  previous: Config,
  next: Config,
): Promise<Notice[]> {
  const apply = async (): Promise<Notice[]> => {
    const warnings = await ctx.smbctl.apply(
      renderSmbConf(next, {
        lanAddress: ctx.lanAddress,
        storages: ctx.storages.map((storage) => storage.name),
      }),
    );
    return warnings.map((line) => ({
      level: "warning",
      code: "apply-warning",
      text: line.slice("warning: ".length, "warning: ".length + MAX_WARNING),
    }));
  };
  if (isDeepStrictEqual(previous, next)) return apply();
  next.revision = previous.revision + 1;
  await ctx.store.save(next);
  // Not the old number: a page that was opened in between must not be taken for a newer one later.
  const restored = { ...previous, revision: next.revision + 1 };
  return undoOnError(apply, () => ctx.store.save(restored));
}

/** Runs a step and, if it fails, undoes the steps before it and passes the error on. */
export async function undoOnError<T>(
  step: () => Promise<T>,
  undo: () => Promise<unknown>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    try {
      await undo();
    } catch (undoError) {
      throw new ServiceError(
        "failed",
        `${messageOf(error)}. The change could not be undone either: ${messageOf(undoError)}. Restart the container to apply config.json again`,
        { cause: error, undoCause: undoError },
      );
    }
    throw error;
  }
}

export function getUser(config: Config, name: string): User {
  const user = config.users.find((candidate) => sameName(candidate.name, name));
  if (user === undefined) throw new ServiceError("not-found", `the user '${name}' does not exist`);
  return user;
}

export function getShare(config: Config, name: string): Share {
  const share = config.shares.find((candidate) => sameName(candidate.name, name));
  if (share === undefined) {
    throw new ServiceError("not-found", `the share '${name}' does not exist`);
  }
  return share;
}

/** Runs a disconnect after a change. A failure is only reported: the change itself is in force. */
export async function disconnect(
  target: "user" | "share",
  name: string,
  action: () => Promise<boolean>,
): Promise<Notice[]> {
  const done = await action().catch(() => false);
  return done ? [] : [{ level: "warning", code: "disconnect-failed", target, name }];
}
