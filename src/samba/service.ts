import type { StatsFs } from "node:fs";
import { statfs } from "node:fs/promises";
import { FileLock } from "../config/lock.ts";
import { ConfigStore } from "../config/store.ts";
import { lanAddress } from "../settings.ts";
import { Smbctl } from "./smbctl.ts";
import type { ServiceContext } from "./transaction.ts";

/** The bytes that programs without root can use. Linux counts the blocks in units of frsize. */
export const freeSpace = ({ bavail, frsize }: Pick<StatsFs, "bavail" | "frsize">): number =>
  bavail * frsize;

/** The service layer in the container, as the CLI and the web UI use it. */
export function containerService(
  env: Readonly<Record<string, string | undefined>>,
): ServiceContext {
  return {
    store: new ConfigStore("/data/config"),
    smbctl: new Smbctl(),
    lock: new FileLock("/run/sambadrome"),
    owner: { uid: Number(env.PUID || 1000), gid: Number(env.PGID || 1000) },
    lanAddress: lanAddress(env),
    sharesDir: "/shares",
    freeBytes: async (folder) => freeSpace(await statfs(folder)),
  };
}
