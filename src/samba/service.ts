import { statfs } from "node:fs/promises";
import { FileLock } from "../config/lock.ts";
import { ConfigStore } from "../config/store.ts";
import { lanAddress } from "../settings.ts";
import { Smbctl } from "./smbctl.ts";
import type { ServiceContext } from "./transaction.ts";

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
    freeBytes: async (folder) => {
      const { bavail, bsize } = await statfs(folder);
      return bavail * bsize;
    },
  };
}
