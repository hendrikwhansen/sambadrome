import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Config,
  type Share,
  storageFolder,
  storageNameSchema,
  storageOf,
} from "../config/schema.ts";
import { messageOf } from "../errors.ts";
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
  state: "available" | "not-mounted";
  /** The names of the shares in it. */
  shares: string[];
}

/** Every storage that is mounted, and then those that shares are in although they are not. */
export async function listStorages(
  { storages }: Pick<ServiceContext, "storages">,
  config: Pick<Config, "shares">,
): Promise<StorageState[]> {
  const mounted = storages.map((storage) => storage.name);
  const gone = new Set(config.shares.map(storageOf).filter((name) => !mounted.includes(name)));
  return [...mounted, ...[...gone].sort()].map((name) => ({
    name,
    folder: storageFolder(name),
    state: mounted.includes(name) ? "available" : "not-mounted",
    shares: config.shares.filter((share) => storageOf(share) === name).map((share) => share.name),
  }));
}

/** What is wrong with a storage and what to do, or undefined. Has no full stop at the end. */
export function storageProblem({ name, folder, state, shares }: StorageState): string | undefined {
  if (state === "available") return undefined;
  return `the storage '${name}' is gone: nothing is mounted at ${folder}. These shares cannot be used until it is back: ${shares.join(", ")}. Mount its folder again in compose.yaml and run 'docker compose up -d'`;
}
