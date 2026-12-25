import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import {
  type Config,
  type Share,
  sameName,
  storageFolder,
  storageNameSchema,
  storageOf,
} from "../config/schema.ts";
import { messageOf, ServiceError } from "../errors.ts";
import { NO_STORAGE } from "../storage.ts";
import { askDisk } from "./disk.ts";
import type { ServiceContext } from "./transaction.ts";

/** A place for the folders of shares. It is mounted in the container. */
export interface Storage {
  name: string;
  /** Its folder. In the container that is storageFolder(name), and in the unit tests another one. */
  dir: string;
}

/** Written by init-samba. Only root can change it. */
const NAMES_FILE = "/run/sambadrome-storage/names";

/** The storages that init-samba found. Throws when its file is not there or cannot be right. */
export function readStorages(file = NAMES_FILE): Storage[] {
  try {
    const names = readFileSync(file, "utf8").split("\n").filter(Boolean);
    return names.map((name) => ({
      name: storageNameSchema.parse(name),
      dir: storageFolder(name),
    }));
  } catch (error) {
    throw new Error(`could not read which storages there are (${file}): ${messageOf(error)}`, {
      cause: error,
    });
  }
}

/** Where the folder of a share really is, or undefined when its storage is not mounted. */
export function realFolder(storages: readonly Storage[], share: Share): string | undefined {
  const storage = storages.find((candidate) => candidate.name === storageOf(share));
  return storage && join(storage.dir, share.path);
}

/** A storage as it is shown. It can also be one that is only named in config.json. */
export interface StorageState {
  name: string;
  /** Where it is, or would be, mounted in the container. */
  folder: string;
  /** "empty": it is mounted and has shares, but the folder of none of them is there. */
  state: "available" | "empty" | "not-mounted";
  /** The names of the shares in it. */
  shares: string[];
}

/**
 * Whether the disk of a storage is probably not mounted on the host. Docker then mounts an empty
 * folder on the system disk instead, and nothing tells the two apart but what is missing. It can
 * only be known for a storage that has shares: none of their folders are there.
 */
async function isEmpty(
  { dir }: Storage,
  shares: readonly Share[],
  folderMissing: ServiceContext["folderMissing"],
): Promise<boolean> {
  // One at a time: the first folder that is there, or that gives no answer, settles it.
  for (const share of shares) if (!(await folderMissing(dir, join(dir, share.path)))) return false;
  return shares.length > 0;
}

/**
 * Every storage that is mounted, and then those that shares are in although they are not. "then"
 * runs for each storage as soon as its state is known, without waiting for the other disks.
 */
export async function listStorages(
  { storages, folderMissing }: Pick<ServiceContext, "storages" | "folderMissing">,
  config: Pick<Config, "shares">,
  then: (storage: StorageState) => Promise<void> = async () => {},
): Promise<StorageState[]> {
  const mounted = new Map(storages.map((storage) => [storage.name, storage]));
  const gone = new Set(config.shares.map(storageOf).filter((name) => !mounted.has(name)));
  return Promise.all(
    [...mounted.keys(), ...[...gone].sort()].map(async (name): Promise<StorageState> => {
      const storage = mounted.get(name);
      const shares = config.shares.filter((share) => storageOf(share) === name);
      let state: StorageState["state"] = "not-mounted";
      if (storage !== undefined) {
        state = (await isEmpty(storage, shares, folderMissing)) ? "empty" : "available";
      }
      const found = {
        name,
        folder: storageFolder(name),
        state,
        shares: shares.map((share) => share.name),
      };
      await then(found);
      return found;
    }),
  );
}

/** What is wrong with a storage and what to do, or undefined. Has no full stop at the end. */
export function storageProblem({ name, folder, state, shares }: StorageState): string | undefined {
  if (state === "available") return undefined;
  if (state === "empty") {
    return `the disk of the storage '${name}' (${folder}) is probably not mounted on the host, because the folders of all its shares are missing: ${shares.join(", ")}. New shares are refused there. Mount the disk and restart the container. If you deleted the folders yourself, delete the shares`;
  }
  return `the storage '${name}' is gone: nothing is mounted at ${folder}. These shares cannot be used until it is back: ${shares.join(", ")}. Mount its folder again in compose.yaml and run 'docker compose up -d'`;
}

/** The storage that a new share gets. One must be named when there are several. */
export function chooseStorage(storages: readonly Storage[], typed: string | undefined): string {
  const names = storages.map((storage) => storage.name);
  const [only] = names;
  if (only === undefined) throw new ServiceError("conflict", NO_STORAGE);
  const field = "storage";
  if (typed === undefined || typed === "") {
    if (names.length === 1) return only;
    throw new ServiceError(
      "invalid",
      `there are several storages, so say which one the share is to be in: ${names.join(", ")}`,
      { field },
    );
  }
  const found = names.find((name) => sameName(name, typed));
  if (found !== undefined) return found;
  throw new ServiceError(
    "invalid",
    `there is no such storage. It must be one of these: ${names.join(", ")}`,
    { field },
  );
}

/** The free bytes in a storage, or undefined when they are not known. */
export async function freeSpaceIn(
  ctx: Pick<ServiceContext, "storages" | "freeBytes" | "mountPoints">,
  name: string,
): Promise<number | undefined> {
  const dir = ctx.storages.find((storage) => storage.name === name)?.dir;
  if (dir === undefined) return undefined;
  const points = await ctx.mountPoints().catch((): string[] => []);
  const below = points.filter((point) => point.startsWith(`${dir}${sep}`));
  // With only folders below /shares mounted, /shares itself is in the container.
  const folder = points.includes(dir) || below.length === 0 ? dir : below[0];
  if (folder === undefined || (folder !== dir && below.length > 1)) return undefined;
  return askDisk(dir, `free ${folder}`, () => ctx.freeBytes(folder));
}

/** Everything that is wrong with the storages, for the status and the dashboard. */
export function storageProblems(storages: readonly StorageState[]): string[] {
  const none = storages.every((storage) => storage.state === "not-mounted");
  const problems = storages.map(storageProblem).filter((problem) => problem !== undefined);
  return none ? [NO_STORAGE, ...problems] : problems;
}
