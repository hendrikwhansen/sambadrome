// Run by the s6 step init-samba as the user webui, before config.json is read. Prints the names of
// the storages for init-samba, one on each line, or nothing when nothing is mounted.
import { readFileSync, statSync } from "node:fs";
import { DEFAULT_STORAGE, storageFolder } from "./config/schema.ts";
import { messageOf } from "./errors.ts";
import { findStorages, type Look, NO_STORAGE, parseMounts } from "./storage.ts";

function look(folder: string): Look | undefined {
  try {
    const info = statSync(folder);
    return { isFolder: info.isDirectory(), id: `${info.dev}:${info.ino}` };
  } catch {
    return undefined;
  }
}

try {
  const mounts = parseMounts(readFileSync("/proc/self/mountinfo", "utf8"));
  const { names, warnings } = findStorages(mounts, look);
  for (const warning of warnings) console.error(`sambadrome: warning: ${warning}`);
  if (names.length === 0) {
    console.error(`sambadrome: warning: ${NO_STORAGE}`);
  } else if (names.some((name) => name !== DEFAULT_STORAGE)) {
    const list = names.map((name) => `${name} (${storageFolder(name)})`).join(", ");
    console.error(`sambadrome: storage: ${list}`);
  }
  for (const name of names) console.log(name);
} catch (error) {
  console.error(`sambadrome: error: ${messageOf(error)}`);
  process.exitCode = 1;
}
