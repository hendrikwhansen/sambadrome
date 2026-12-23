import type { StatsFs } from "node:fs";
import { readFile, stat, statfs } from "node:fs/promises";
import { FileLock } from "../config/lock.ts";
import { ConfigStore } from "../config/store.ts";
import { lanAddress } from "../settings.ts";
import { askDisk } from "./disk.ts";
import { Smbctl } from "./smbctl.ts";
import { readStorages } from "./storages.ts";
import type { ServiceContext } from "./transaction.ts";

/** The bytes that programs without root can use. Linux counts the blocks in units of frsize. */
export const freeSpace = ({ bavail, frsize }: Pick<StatsFs, "bavail" | "frsize">): number =>
  bavail * frsize;

/** The mount points in the text of /proc/self/mountinfo, which writes a space as \040. */
export const mountPointsIn = (mountinfo: string): string[] =>
  mountinfo
    .split("\n")
    .map((line) => line.split(" ")[4])
    .filter((point) => point !== undefined)
    .map((point) =>
      point.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8))),
    );

/** The service layer in the container, as the CLI and the web UI use it. */
export function containerService(
  env: Readonly<Record<string, string | undefined>>,
  storages = readStorages(),
): ServiceContext {
  return {
    store: new ConfigStore("/data/config"),
    smbctl: new Smbctl(),
    lock: new FileLock("/run/sambadrome"),
    owner: { uid: Number(env.PUID || 1000), gid: Number(env.PGID || 1000) },
    lanAddress: lanAddress(env),
    storages,
    freeBytes: async (folder) => freeSpace(await statfs(folder)),
    mountPoints: async () => mountPointsIn(await readFile("/proc/self/mountinfo", "utf8")),
    folderMissing: async (dir, folder) =>
      (await askDisk(dir, `folder ${folder}`, () =>
        stat(folder).then(
          (info) => !info.isDirectory(),
          (error: NodeJS.ErrnoException) => ["ENOENT", "ENOTDIR"].includes(error.code ?? ""),
        ),
      )) === true,
  };
}
