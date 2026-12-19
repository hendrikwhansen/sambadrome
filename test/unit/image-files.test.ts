import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";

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
  const froms = dockerfile.split("\n").filter((line) => line.startsWith("FROM"));
  assert.ok(froms.length >= 1);
  for (const from of froms) assert.match(from, /^FROM (--platform=\S+ )?alpine:3\.25( AS \w+)?$/);
  assert.equal(froms.at(-1), "FROM alpine:3.25");
  assert.match(dockerfile, /apk add .*\bs6-overlay\b.*\bsudo\b/);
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

test("sudo lets webui run only smbctl as root", () => {
  assert.equal(
    read("rootfs/etc/sudoers.d/webui"),
    "webui ALL=(root) NOPASSWD: /usr/local/bin/smbctl\n",
  );
});

test("init-samba is a oneshot that runs its script", () => {
  assert.equal(read("rootfs/etc/s6-overlay/s6-rc.d/init-samba/type"), "oneshot\n");
  assert.equal(
    read("rootfs/etc/s6-overlay/s6-rc.d/init-samba/up"),
    "/etc/s6-overlay/scripts/init-samba\n",
  );
  assert.equal(read("rootfs/etc/s6-overlay/s6-rc.d/smbd/dependencies.d/init-samba"), "");
});

test("smbctl and init-samba start with the right interpreter", () => {
  assert.ok(read("rootfs/usr/local/bin/smbctl").startsWith("#!/bin/sh\n"));
  assert.ok(
    read("rootfs/etc/s6-overlay/scripts/init-samba").startsWith("#!/command/with-contenv sh\n"),
  );
});

test("smbctl contains the whole [global] section of smb.conf", () => {
  const match = read("rootfs/usr/local/bin/smbctl").match(/cat <<'END'\n([\s\S]*?)\nEND\n/);
  assert.ok(match);
  assert.equal(`${match[1]}\n`, smbConf);
});

test("the renderer writes the same [global] section as smb.conf", () => {
  assert.ok(renderSmbConf({ version: 1, shares: [], users: [] }).startsWith(smbConf));
});

test("smbctl never passes the password as an argument", () => {
  const lines = read("rootfs/usr/local/bin/smbctl")
    .split("\n")
    .filter((line) => line.includes("$password"));
  assert.ok(lines.length > 0);
  for (const line of lines) {
    // These are built into the shell, so the password never becomes an argument of a program.
    assert.match(line.trimStart(), /^(IFS= read|case|\[|printf)\b|^\[ /, line);
  }
});

test("posh-samba starts with the right interpreter and is made executable", () => {
  assert.ok(read("rootfs/usr/local/bin/posh-samba").startsWith("#!/bin/sh\n"));
  assert.ok(dockerfile.includes("/usr/local/bin/posh-samba"));
});
