import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadSessionKey } from "../../../src/auth/session-key.ts";

async function inTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "posh-samba-key-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("loadSessionKey", () => {
  it("creates a missing key with 32 bytes and returns the same one next time", async () => {
    await inTempDir(async (dir) => {
      const key = await loadSessionKey(dir);
      assert.equal(key.length, 32);
      assert.deepEqual(await readFile(join(dir, "session.key")), key);
      assert.deepEqual(await loadSessionKey(dir), key);
      assert.deepEqual(await readdir(dir), ["session.key"]);
    });
  });

  it("replaces a file with another length", async () => {
    await inTempDir(async (dir) => {
      await writeFile(join(dir, "session.key"), "short");
      const key = await loadSessionKey(dir);
      assert.equal(key.length, 32);
      assert.deepEqual(await readFile(join(dir, "session.key")), key);
      assert.deepEqual(await readdir(dir), ["session.key"]);
    });
  });
});
