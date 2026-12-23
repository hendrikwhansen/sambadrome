import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { askDisk } from "../../../src/samba/disk.ts";
import { containerService, freeSpace, mountPointsIn } from "../../../src/samba/service.ts";

test("the files in the shares are owned by PUID and PGID, or 1000", () => {
  assert.deepEqual(containerService({ PUID: "1234", PGID: "100" }, []).owner, {
    uid: 1234,
    gid: 100,
  });
  assert.deepEqual(containerService({}, []).owner, { uid: 1000, gid: 1000 });
  assert.deepEqual(containerService({ PUID: "", PGID: "" }, []).owner, { uid: 1000, gid: 1000 });
});

test("LAN_IP is the address that smbd listens on", () => {
  assert.equal(containerService({ LAN_IP: "192.168.1.10" }, []).lanAddress, "192.168.1.10");
  assert.equal(containerService({}, []).lanAddress, undefined);
  assert.equal(containerService({ LAN_IP: "" }, []).lanAddress, undefined);
});

test("the storages are those it is given", () => {
  const storages = [{ name: "media", dir: "/storage/media" }];
  assert.deepEqual(containerService({}, storages).storages, storages);
});

test("the free space is counted in units of frsize, not bsize", () => {
  // A FUSE disk can report a larger block size for transfers than the unit it counts blocks in.
  const answer = { bavail: 1000, bsize: 1_048_576, frsize: 4096 };
  assert.equal(freeSpace(answer), 4_096_000);
});

test("the mount points are read from mountinfo, where a space is written as \\040", () => {
  const mountinfo = [
    "22 1 0:21 / / rw,relatime - overlay overlay rw",
    "31 22 8:1 /media /shares/My\\040Media rw - ext4 /dev/sda1 rw",
    "32 22 8:1 /x /shares/a\\134b rw shared:1 - ext4 /dev/sda1 rw",
    "",
  ].join("\n");
  assert.deepEqual(mountPointsIn(mountinfo), ["/", "/shares/My Media", "/shares/a\\b"]);
});

test("only a folder that is certainly not there is missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-folders-"));
  try {
    const { folderMissing } = containerService({}, []);
    await mkdir(join(dir, "folder"));
    await writeFile(join(dir, "file"), "");
    assert.equal(await folderMissing(dir, join(dir, "folder")), false);
    assert.equal(await folderMissing(dir, join(dir, "file")), true);
    assert.equal(await folderMissing(dir, join(dir, "nothing")), true);
    assert.equal(await folderMissing(dir, join(dir, "file", "below")), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a folder on a disk that does not answer is not certainly missing", async () => {
  // A disk of its own: it stays unanswered for the rest of the process.
  const dir = join(tmpdir(), "sambadrome-no-answer");
  await askDisk(dir, "other", () => new Promise(() => {}), 10);
  const { folderMissing } = containerService({}, []);
  assert.equal(await folderMissing(dir, join(dir, "nothing")), false);
});
