import assert from "node:assert/strict";
import { test } from "node:test";
import { containerService } from "../../../src/samba/service.ts";

test("the files in the shares are owned by PUID and PGID, or 1000", () => {
  assert.deepEqual(containerService({ PUID: "1234", PGID: "100" }).owner, { uid: 1234, gid: 100 });
  assert.deepEqual(containerService({}).owner, { uid: 1000, gid: 1000 });
  assert.deepEqual(containerService({ PUID: "", PGID: "" }).owner, { uid: 1000, gid: 1000 });
});

test("LAN_IP is the address that smbd listens on", () => {
  assert.equal(containerService({ LAN_IP: "192.168.1.10" }).lanAddress, "192.168.1.10");
  assert.equal(containerService({}).lanAddress, undefined);
  assert.equal(containerService({ LAN_IP: "" }).lanAddress, undefined);
});

test("the shares are in /shares", () => {
  assert.equal(containerService({}).sharesDir, "/shares");
});
