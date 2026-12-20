import assert from "node:assert/strict";
import { test } from "node:test";
import { containerService } from "../../../src/samba/service.ts";

test("the files in the shares are owned by PUID and PGID, or 1000", () => {
  assert.deepEqual(containerService({ PUID: "1234", PGID: "100" }).owner, { uid: 1234, gid: 100 });
  assert.deepEqual(containerService({}).owner, { uid: 1000, gid: 1000 });
  assert.deepEqual(containerService({ PUID: "", PGID: "" }).owner, { uid: 1000, gid: 1000 });
});
