import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../config/atomic-file.ts";
import { errorCode } from "../config/store.ts";

const KEY_BYTES = 32;

/** Reads the key that the session cookies are encrypted with. A missing or damaged one is replaced. */
export async function loadSessionKey(dir: string): Promise<Buffer> {
  const file = join(dir, "session.key");
  const existing = await readFile(file).catch((error) => {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  });
  if (existing?.length === KEY_BYTES) return existing;
  const key = randomBytes(KEY_BYTES);
  await writeFileAtomic(file, key, 0o600);
  return key;
}
