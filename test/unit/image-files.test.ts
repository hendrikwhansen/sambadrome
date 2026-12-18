import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..", "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

const smbConf = read("rootfs/etc/samba/smb.conf");
const dockerfile = read("Dockerfile");

test("smb.conf has only a [global] section", () => {
  const sections = smbConf
    .split("\n")
    .map((line) => /^\s*\[(.+)\]\s*$/.exec(line)?.[1])
    .filter((name) => name !== undefined);
  assert.deepEqual(sections, ["global"]);
});

test("smb.conf keeps the security settings from VISION.md", () => {
  const settings = new Map<string, string>();
  for (const raw of smbConf.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    settings.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  assert.equal(settings.get("server min protocol"), "SMB2_10");
  assert.equal(settings.get("disable netbios"), "yes");
  assert.equal(settings.get("map to guest"), "never");
  assert.equal(settings.get("load printers"), "no");
  assert.equal(settings.get("server role"), "standalone server");
});

test("Dockerfile uses the pinned Alpine base and Alpine's s6-overlay", () => {
  const from = dockerfile.split("\n").find((line) => line.startsWith("FROM"));
  assert.equal(from, "FROM alpine:3.25");
  assert.match(dockerfile, /apk add .*\bs6-overlay\b/);
  assert.ok(dockerfile.includes('ENTRYPOINT ["/init"]'));
});

test("Dockerfile has the OCI labels", () => {
  assert.ok(
    dockerfile.includes(
      'org.opencontainers.image.source="https://github.com/hendrikwhansen/posh-samba"',
    ),
  );
  assert.ok(dockerfile.includes('org.opencontainers.image.licenses="MIT"'));
});

test("s6 scripts use /bin/sh", () => {
  assert.ok(read("rootfs/etc/s6-overlay/s6-rc.d/smbd/run").startsWith("#!/bin/sh\n"));
  assert.equal(read("rootfs/etc/s6-overlay/s6-rc.d/smbd/type").trim(), "longrun");
});
