import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";

/** How much a folder holds, for the page that asks whether its files are to be deleted. */
export type FolderSize =
  /** With "more", counting was stopped: the folder holds at least this much. */
  | { state: "counted"; files: number; bytes: number; more: boolean }
  | { state: "missing" }
  | { state: "unknown" };

/**
 * Counts the files in a folder and below it, and their size. Links are counted and not followed. It
 * stops after about "ms" milliseconds, also when the disk does not answer, and never fails.
 */
export async function folderSize(
  folder: string,
  { ms = 1000, now = Date.now }: { ms?: number; now?: () => number } = {},
): Promise<FolderSize> {
  const found = { files: 0, bytes: 0 };
  let stopped = false;
  const deadline = now() + ms;
  const stop = () => {
    stopped ||= now() >= deadline;
    return stopped;
  };
  /** "Stopped" with nothing counted says nothing, so the size is then not known. */
  const partly = (): FolderSize =>
    found.files === 0 ? { state: "unknown" } : { state: "counted", ...found, more: true };

  async function walk(): Promise<FolderSize> {
    try {
      if (!(await lstat(folder)).isDirectory()) return { state: "unknown" };
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      return { state: missing ? "missing" : "unknown" };
    }
    // One folder is open at a time, however deep the tree is.
    const folders = [folder];
    for (let current = folders.pop(); current !== undefined; current = folders.pop()) {
      try {
        for await (const entry of await opendir(current)) {
          if (stop()) return partly();
          const path = join(current, entry.name);
          if (entry.isDirectory()) {
            folders.push(path);
            continue;
          }
          try {
            const info = await lstat(path);
            if (info.isFile()) found.bytes += info.size;
          } catch (error) {
            // A name that is not UTF-8 cannot be looked up. Every other missing file is gone.
            if (entry.name.includes("\uFFFD") || !isGone(error)) return { state: "unknown" };
            continue;
          }
          found.files++;
        }
      } catch (error) {
        // A folder that was removed meanwhile holds nothing.
        if (current.includes("\uFFFD") || !isGone(error)) return { state: "unknown" };
      }
    }
    return { state: "counted", ...found, more: false };
  }

  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<FolderSize>((resolve) => {
    timer = setTimeout(() => {
      stopped = true;
      resolve(partly());
    }, ms);
  });
  try {
    return await Promise.race([walk(), late]);
  } finally {
    clearTimeout(timer);
  }
}

const isGone = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

/** Units of 1000, as macOS and the limit of a Time Machine share use them. */
const UNITS = ["kB", "MB", "GB", "TB", "PB"];

/** A size such as "3.4 MB". It is rounded down, so that "more than" stays true. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const rounded = value < 10 ? Math.floor(value * 10) / 10 : Math.floor(value);
  return `${rounded} ${UNITS[unit]}`;
}

/** What a folder holds, as a sentence. */
export function describeFolderSize(size: FolderSize): string {
  if (size.state === "missing") return "The folder does not exist.";
  if (size.state === "unknown") return "How much the folder holds is not known.";
  const more = size.more ? "more than " : "";
  const files = `${size.files} ${size.files === 1 ? "file" : "files"}`;
  return `The folder holds ${more}${files}, ${more}${formatBytes(size.bytes)}.`;
}
