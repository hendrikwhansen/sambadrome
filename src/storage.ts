import { DEFAULT_STORAGE, sameName, storageFolder, storageNameSchema } from "./config/schema.ts";

/** One line of /proc/self/mountinfo. */
export interface Mount {
  /** The device number, such as "8:1". Two mounts of the same disk have the same. */
  device: string;
  /** The folder on the disk that is mounted. */
  root: string;
  /** Where it is mounted in the container. */
  point: string;
  type: string;
  source: string;
}

/** What is known about a folder in the container. */
export interface Look {
  isFolder: boolean;
  /** The device and inode, which are the same for the same folder. */
  id: string;
}

/** mountinfo writes a space, a tab, a line break and a backslash as \040 and so on. */
const decode = (text: string): string =>
  text.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 8)));

/** The mounts in the text of mountinfo. Only the last one counts when two are at the same place. */
export function parseMounts(mountinfo: string): Mount[] {
  const mounts = new Map<string, Mount>();
  for (const line of mountinfo.split("\n")) {
    // <id> <parent> <device> <root> <point> <options> <any number of tags> - <type> <source> <options>
    const fields = line.split(" ");
    const [, , device, root, point] = fields;
    const [type = "", source = ""] = fields.slice(fields.indexOf("-", 6) + 1);
    if (device === undefined || root === undefined || point === undefined) continue;
    const mount = {
      device,
      root: decode(root),
      point: decode(point),
      type,
      source: decode(source),
    };
    mounts.delete(mount.point);
    mounts.set(mount.point, mount);
  }
  return [...mounts.values()];
}

/** Whether one path is the other, or is inside it. */
const overlap = (a: string, b: string): boolean => {
  const [first, second] = [a, b].map((path) => `${path.replace(/\/+$/, "")}/`) as [string, string];
  return first.startsWith(second) || second.startsWith(first);
};

const isAtOrBelow = (point: string, folder: string): boolean =>
  point === folder || point.startsWith(`${folder}/`);

/** The folder on the disk. NFS shows "/" for every folder, and the real one with the source. */
const folderOnDisk = ({ type, root, source }: Mount): string =>
  /^nfs4?$/.test(type) ? source : root;

/** Said when there is no storage at all. */
export const NO_STORAGE =
  "nothing is mounted at /shares or below /storage, so there is no place for files. No share can be used or created. Mount a folder in compose.yaml and run 'docker compose up -d'";

/** Where to put a folder so that it becomes a storage. */
const HOW = "Mount each folder directly below /storage, such as /mnt/disk2/media:/storage/media";

/**
 * Finds the storages in the mounts of the container: /shares, and every folder that is mounted
 * directly below /storage. Throws when a name cannot be used, or when two of them share files.
 */
export function findStorages(
  mounts: readonly Mount[],
  look: (folder: string) => Look | undefined,
): { names: string[]; warnings: string[] } {
  const names: string[] = [];
  const warnings: string[] = [];
  const below = mounts.filter((mount) => isAtOrBelow(mount.point, "/storage"));
  for (const { point } of below) {
    const name = /^\/storage\/([^/]+)$/.exec(point)?.[1];
    if (name === undefined) continue;
    const found = look(point);
    if (found?.isFolder !== true) {
      const why =
        found === undefined
          ? "cannot be read, so it is not used as a storage. Check the disk or the network drive on the host, and restart the container"
          : `is not a folder, so it is not used as a storage. ${HOW}`;
      warnings.push(`${JSON.stringify(point)} ${why}`);
      continue;
    }
    const problem = storageNameSchema.safeParse(name).error?.issues[0]?.message;
    if (problem !== undefined) {
      throw new Error(
        `the folder mounted at ${JSON.stringify(point)} cannot be a storage: its name ${problem}. Change the right side of the volume in compose.yaml`,
      );
    }
    if (sameName(name, DEFAULT_STORAGE)) {
      throw new Error(
        `the folder mounted at ${point} cannot be a storage: '${DEFAULT_STORAGE}' is the name of the storage at /shares. Change the right side of the volume in compose.yaml`,
      );
    }
    const same = names.find((other) => sameName(other, name));
    if (same !== undefined) {
      throw new Error(
        `/storage/${same} and ${point} have the same name, because capital and small letters are not told apart. Change the right side of one of the volumes in compose.yaml`,
      );
    }
    names.push(name);
  }
  names.sort();
  // A disk that is only mounted below /shares has always worked.
  if (mounts.some((mount) => isAtOrBelow(mount.point, "/shares"))) names.unshift(DEFAULT_STORAGE);
  for (const { point } of below) {
    if (names.some((name) => isAtOrBelow(point, storageFolder(name)))) continue;
    if (warnings.some((warning) => warning.startsWith(JSON.stringify(point)))) continue;
    warnings.push(`what is mounted at ${JSON.stringify(point)} is not used. ${HOW}`);
  }
  checkOverlaps(mounts, names, look);
  return { names, warnings };
}

/** Throws when two storages, or what is mounted inside them, have files in common. */
function checkOverlaps(
  mounts: readonly Mount[],
  names: readonly string[],
  look: (folder: string) => Look | undefined,
): void {
  const owned = names.flatMap((name) => {
    const folder = storageFolder(name);
    return mounts
      .filter((mount) => isAtOrBelow(mount.point, folder))
      .map((mount) => ({ mount, folder }));
  });
  for (const [index, a] of owned.entries()) {
    for (const b of owned.slice(index + 1)) {
      if (a.folder === b.folder || a.mount.device !== b.mount.device) continue;
      const [first, second] = [folderOnDisk(a.mount), folderOnDisk(b.mount)];
      if (!overlap(first, second)) continue;
      // Some file systems show the same text for every folder. Then the folders themselves decide.
      const [one, two] = [look(a.mount.point), look(b.mount.point)];
      if (first === second && one && two && one.id !== two.id) continue;
      throw new Error(
        `${a.mount.point} and ${b.mount.point} have files in common: on the host, they are the same folder, or one is inside the other. Deleting a share in one could delete the files of a share in the other. Mount two separate folders in compose.yaml`,
      );
    }
  }
}
