import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import { join } from "node:path";
import type { Share } from "../config/schema.ts";
import { askDisk } from "./disk.ts";
import type { Notice } from "./notices.ts";
import { realFolder } from "./storages.ts";
import type { ServiceContext } from "./transaction.ts";

/** GB as macOS shows them. */
const BYTES_PER_GB = 1_000_000_000;

/** A Mac's Info.plist has less than 1 KB. */
const MAX_PLIST = 64 * 1024;

/** The folder of a backup, in any spelling. Samba counts only names that end in "sparsebundle". */
const BACKUP = /\.(sparsebundle|backupbundle)$/i;

const isMissing = (error: unknown): boolean =>
  ["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "");

/**
 * The size of one band, read the way Samba does: the first line that has only the key, and the
 * number alone on the line after it. A line ends at its first CR.
 */
async function bandSize(bundle: string): Promise<number | undefined> {
  // SMB users write here: a link is not followed, and a pipe does not make this wait.
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
  let file: Awaited<ReturnType<typeof open>>;
  try {
    file = await open(join(bundle, "Info.plist"), O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
  try {
    if (!(await file.stat()).isFile()) return undefined;
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_PLIST), 0, MAX_PLIST, 0);
    const text = buffer.toString("utf8", 0, bytesRead);
    const lines = text.split("\n").map((line) => line.split("\r", 1)[0] ?? "");
    const key = lines.findIndex((line) => /^[ \t]*<key>band-size<\/key>$/.test(line));
    if (key === -1) return undefined;
    const found = /^[ \t]*<integer>(\d{1,15})<\/integer>$/.exec(lines[key + 1] ?? "");
    return found === null ? undefined : Number(found[1]);
  } finally {
    await file.close();
  }
}

/** The number of band files in a backup. Stops counting at "most". */
async function countBands(bundle: string, most = Number.POSITIVE_INFINITY): Promise<number> {
  const folder = join(bundle, "bands");
  try {
    if (!(await lstat(folder)).isDirectory()) return 0;
    let count = 0;
    for await (const _ of await opendir(folder)) {
      count++;
      if (count >= most) break;
    }
    return count;
  } catch (error) {
    if (isMissing(error)) return 0;
    throw error;
  }
}

/** The names of the folders directly in a folder that match, sorted. */
async function foldersIn(folder: string, matches: (name: string) => boolean): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of await opendir(folder)) {
    if (entry.isDirectory() && matches(entry.name)) names.push(entry.name);
  }
  return names.sort();
}

/** What the backups in a folder use, in bytes, counted as Samba does for the limit. */
export async function usedByBackups(folder: string): Promise<number> {
  let used = 0;
  for (const name of await foldersIn(folder, (name) => name.endsWith("sparsebundle"))) {
    const bundle = join(folder, name);
    const size = await bandSize(bundle);
    if (size !== undefined) used += size * (await countBands(bundle));
  }
  return used;
}

/** Whether a folder has something else than backups. A Mac leaves names with a dot first itself. */
export async function hasOtherFiles(folder: string): Promise<boolean> {
  for await (const entry of await opendir(folder)) {
    if (entry.name.startsWith(".") || entry.name === "lost+found") continue;
    if (!(entry.isDirectory() && BACKUP.test(entry.name))) return true;
  }
  return false;
}

/** The first backup, by name, that has band files and that Samba does not count for the limit. */
export async function uncountedBackup(folder: string): Promise<string | undefined> {
  for (const name of await foldersIn(folder, (name) => BACKUP.test(name))) {
    const bundle = join(folder, name);
    try {
      if ((await countBands(bundle, 1)) === 0) continue; // a Mac may be creating it right now
      if (!name.endsWith("sparsebundle") || (await bandSize(bundle)) === undefined) return name;
    } catch {
      // This process may not read it, but smbd perhaps can.
    }
  }
  return undefined;
}

/**
 * Whether there is a backup folder in a folder, also in a share that is not for Time Machine. It
 * never fails: it is false when the disk fails or does not answer within a second.
 */
export async function hasBackups(disk: string, folder: string): Promise<boolean> {
  const found = await askDisk(disk, `backups ${folder}`, async () => {
    const backups = await foldersIn(folder, (name) => BACKUP.test(name));
    return backups.length > 0;
  });
  return found === true;
}

// The functions below never fail: what cannot be read gives no warning, and no change is refused.

/** Warns when the limit of a Time Machine share is larger than the room there is for backups. */
export async function spaceWarning(ctx: ServiceContext, share: Share): Promise<Notice[]> {
  const limitGB = share.timeMachineGB;
  const folder = realFolder(ctx.storages, share);
  if (limitGB === undefined || folder === undefined) return [];
  try {
    const room = (await ctx.freeBytes(folder)) + (await usedByBackups(folder));
    if (limitGB * BYTES_PER_GB <= room) return [];
    const roomGB = Math.floor(room / BYTES_PER_GB);
    return [{ level: "warning", code: "limit-over-space", share: share.name, limitGB, roomGB }];
  } catch {
    return [];
  }
}

/** Warns when the folder of a Time Machine share has files that the limit does not count. */
export async function otherFilesWarning(ctx: ServiceContext, share: Share): Promise<Notice[]> {
  const folder = realFolder(ctx.storages, share);
  if (share.timeMachineGB === undefined || folder === undefined) return [];
  const other = await hasOtherFiles(folder).catch(() => false);
  return other ? [{ level: "warning", code: "other-files", share: share.name }] : [];
}

/** The backup in a Time Machine share that the limit does not work for, if there is one. */
export async function notCounted(ctx: ServiceContext, share: Share): Promise<string | undefined> {
  const folder = realFolder(ctx.storages, share);
  if (share.timeMachineGB === undefined || folder === undefined) return undefined;
  return uncountedBackup(folder).catch(() => undefined);
}
