import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { describeFolderSize, folderSize, formatBytes } from "../../../src/samba/folder-size.ts";

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "sambadrome-size-"));
});
after(() => rm(dir, { recursive: true, force: true }));

describe("folderSize", () => {
  it("counts the files and their size, also hidden ones and those far down", async () => {
    const folder = join(dir, "files");
    await mkdir(join(folder, "a", "b", "c"), { recursive: true });
    await mkdir(join(folder, "empty"));
    await writeFile(join(folder, "one"), "12345");
    await writeFile(join(folder, ".hidden"), "123");
    await writeFile(join(folder, "a", "b", "c", "two"), "1234567890");
    assert.deepEqual(await folderSize(folder), {
      state: "counted",
      files: 3,
      bytes: 18,
      more: false,
    });
  });

  it("counts a link and does not follow it", async (t) => {
    const folder = join(dir, "linked");
    const outside = join(dir, "outside");
    await mkdir(folder);
    await mkdir(outside);
    await writeFile(join(outside, "large"), "x".repeat(1000));
    try {
      // A junction needs no rights on Windows, and is a plain link elsewhere.
      await symlink(outside, join(folder, "link"), "junction");
    } catch {
      return t.skip("links cannot be made here");
    }
    assert.deepEqual(await folderSize(folder), {
      state: "counted",
      files: 1,
      bytes: 0,
      more: false,
    });
    assert.deepEqual(await folderSize(join(folder, "link")), { state: "unknown" });
  });

  it("stops when the time is up, and says that there is more", async () => {
    const folder = join(dir, "many");
    await mkdir(folder);
    for (let i = 0; i < 20; i++) await writeFile(join(folder, `${i}`), "12");
    let time = 0;
    // Every look at this clock takes a second, so the tenth entry is too late. The real timer is
    // far longer than the test.
    const size = await folderSize(folder, { ms: 10_000, now: () => (time += 1000) });
    assert.deepEqual(size, { state: "counted", files: 9, bytes: 18, more: true });
  });

  it("does not know the size when the time is up before anything is counted", async () => {
    const folder = join(dir, "slow");
    await mkdir(folder);
    await writeFile(join(folder, "file"), "");
    assert.deepEqual(await folderSize(folder, { ms: 0 }), { state: "unknown" });
  });

  it("tells a missing folder from one that cannot be counted", async () => {
    await writeFile(join(dir, "a-file"), "");
    assert.deepEqual(await folderSize(join(dir, "nothing")), { state: "missing" });
    assert.deepEqual(await folderSize(join(dir, "a-file")), { state: "unknown" });
  });
});

describe("the text of a size", () => {
  it("uses units of 1000 and rounds down", () => {
    const sizes = [0, 1, 999, 1000, 1999, 12_345, 3_450_000, 150_999_000_000, 1_200_000_000_000];
    assert.deepEqual(sizes.map(formatBytes), [
      "0 bytes",
      "1 byte",
      "999 bytes",
      "1 kB",
      "1.9 kB",
      "12 kB",
      "3.4 MB",
      "150 GB",
      "1.2 TB",
    ]);
  });

  it("says how much, more than how much, or that it is not known", () => {
    const counted = { state: "counted", files: 1, bytes: 2000, more: false } as const;
    assert.equal(describeFolderSize(counted), "The folder holds 1 file, 2 kB.");
    assert.equal(
      describeFolderSize({ ...counted, files: 5000, more: true }),
      "The folder holds more than 5000 files, more than 2 kB.",
    );
    assert.equal(
      describeFolderSize({ state: "unknown" }),
      "How much the folder holds is not known.",
    );
    assert.equal(describeFolderSize({ state: "missing" }), "The folder does not exist.");
  });
});
