import assert from "node:assert/strict";
import { test } from "node:test";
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
