import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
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
  assert.equal(settings.get("restrict anonymous"), "2");
  assert.equal(settings.get("load printers"), "no");
  assert.equal(settings.get("server role"), "standalone server");
});

test("smb.conf has the settings for Macs, and none that delete ._ files", () => {
  const settings = smbConf.split("\n").filter((line) => /vfs objects|fruit:/.test(line));
  assert.deepEqual(settings, [
    "   vfs objects = fruit streams_xattr",
    "   fruit:metadata = stream",
    "   fruit:nfs_aces = no",
    "   fruit:veto_appledouble = no",
  ]);
});

test("Dockerfile uses the pinned Alpine base and Alpine's s6-overlay", () => {
  const froms = dockerfile.split("\n").filter((line) => line.startsWith("FROM"));
  assert.ok(froms.length >= 1);
  for (const from of froms) assert.match(from, /^FROM (--platform=\S+ )?alpine:3\.25( AS \w+)?$/);
  // CI builds this stage again every time, by its name.
  assert.equal(froms.at(-1), "FROM alpine:3.25 AS image");
  assert.match(dockerfile, /apk add .*\bs6-overlay\b/);
  // Fixes from Alpine for the packages of the base image. "apk add" does not upgrade them.
  assert.match(dockerfile, /^RUN apk upgrade --no-cache \\\r?\n && apk add --no-cache /m);
  assert.ok(dockerfile.includes('ENTRYPOINT ["/init"]'));
});

test("Dockerfile has the OCI labels", () => {
  assert.ok(
    dockerfile.includes(
      'org.opencontainers.image.source="https://github.com/hendrikwhansen/sambadrome"',
    ),
  );
  assert.ok(dockerfile.includes('org.opencontainers.image.licenses="MIT"'));
});

test("s6-overlay stops within the time Docker gives it", () => {
  assert.ok(dockerfile.includes("ENV S6_KILL_GRACETIME=1000"));
});

test("s6 scripts use /bin/sh", () => {
  assert.ok(read("rootfs/etc/s6-overlay/s6-rc.d/smbd/run").startsWith("#!/bin/sh\n"));
  assert.equal(read("rootfs/etc/s6-overlay/s6-rc.d/smbd/type").trim(), "longrun");
});

test("only webui can reach smbctl as root, and nothing else runs as root for it", () => {
  const dir = "rootfs/etc/s6-overlay/s6-rc.d/smbctl";
  const run = read(`${dir}/run`);
  assert.ok(run.startsWith("#!/bin/sh\n"));
  assert.ok(
    run.endsWith(`
install -d -o root -g webui -m 0750 /run/sambadrome-smbctl
exec s6-ipcserver -1 -a 0666 -c 40 -C 40 /run/sambadrome-smbctl/socket \\
  s6-ipcserver-access -v 0 -E -l 0 -i /etc/sambadrome/smbctl-access \\
  s6-sudod -t 2000 /usr/local/bin/smbctl >&3 3>&-
`),
  );
  assert.equal(read(`${dir}/type`), "longrun\n");
  assert.equal(read(`${dir}/notification-fd`), "3\n");
  assert.equal(read("rootfs/etc/s6-overlay/s6-rc.d/init-samba/dependencies.d/smbctl"), "");
  const access = join(root, "rootfs/etc/sambadrome/smbctl-access");
  const files = readdirSync(access, { recursive: true, encoding: "utf8" });
  assert.deepEqual(files.map((file) => file.replaceAll("\\", "/")).sort(), [
    "uid",
    "uid/64000",
    "uid/64000/allow",
  ]);
  assert.match(dockerfile, /adduser .* -u 64000 .* webui/);
});

test("the image has no sudo and no setuid programs", () => {
  assert.doesNotMatch(dockerfile, /\bsudo\b/);
  assert.ok(!existsSync(join(root, "rootfs/etc/sudoers.d")));
  assert.ok(dockerfile.includes("&& find / -xdev -perm /6000 -type f -exec chmod a-s {} +"));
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
  assert.ok(renderSmbConf(emptyConfig()).startsWith(smbConf));
});

test("smbctl and the renderer write the same LAN binding", () => {
  assert.ok(
    read("rootfs/usr/local/bin/smbctl").includes(
      String.raw`'   interfaces = %s\n   bind interfaces only = yes\n'`,
    ),
  );
  assert.equal(
    renderSmbConf(emptyConfig(), { lanAddress: "192.168.1.10" }),
    `${smbConf}   interfaces = 192.168.1.10\n   bind interfaces only = yes\n`,
  );
});

/** The commands in a shell script that use $password and are not built into the shell. */
function commandsGivenPassword(script: string): string[] {
  return script
    .replaceAll("\\\n", " ")
    .split(/\n|\|\|?|&&?|;|\$\(|\)|`/)
    .map((command) => command.trim())
    .filter((command) => /\$\{?#?password\b/.test(command))
    .filter((command) => !/^(printf|\[|case) /.test(command));
}

test("smbctl never passes the password as an argument", () => {
  const script = read("rootfs/usr/local/bin/smbctl");
  assert.ok(script.includes("$password"));
  assert.deepEqual(commandsGivenPassword(script), []);
});

test("the check for passwords as arguments finds them in every form", () => {
  for (const password of ["$password", "$password".replace("password", "{password}")]) {
    for (const line of [
      `smbpasswd -a "$1" "${password}"`,
      `smbpasswd -a "$1" \\\n  "${password}"`,
      `printf x | smbpasswd -s "${password}"`,
      `[ -n "$1" ] && smbpasswd "${password}"`,
      `result="$(smbpasswd "${password}")"`,
      `/usr/bin/printf %s "${password}"`,
    ]) {
      assert.equal(commandsGivenPassword(line).length, 1, line);
    }
    const piped = `printf %s "${password}" | smbpasswd -s`;
    assert.deepEqual(commandsGivenPassword(piped), []);
  }
});

test("sambadrome starts with the right interpreter and is made executable", () => {
  assert.ok(read("rootfs/usr/local/bin/sambadrome").startsWith("#!/bin/sh\n"));
  assert.ok(dockerfile.includes("/usr/local/bin/sambadrome"));
});

test("reset-admin starts with the right interpreter and is made executable", () => {
  assert.ok(read("rootfs/usr/local/bin/reset-admin").startsWith("#!/bin/sh\n"));
  assert.ok(dockerfile.includes("/usr/local/bin/reset-admin"));
});

test("the webui service runs as webui and starts after init-samba", () => {
  const dir = "rootfs/etc/s6-overlay/s6-rc.d/webui";
  const run = read(`${dir}/run`);
  assert.ok(run.startsWith("#!/command/with-contenv sh\n"));
  assert.ok(run.includes("s6-setuidgid webui"));
  assert.equal(read(`${dir}/type`), "longrun\n");
  assert.equal(read(`${dir}/dependencies.d/init-samba`), "");
  assert.equal(read("rootfs/etc/s6-overlay/user-bundles.d/user/contents.d/webui"), "");
});

test("the Dockerfile deletes the sodium-native builds that are not for Alpine", () => {
  assert.match(
    dockerfile,
    /npm ci --omit=dev --ignore-scripts[^\n]*\\\n\s*&& find node_modules -path '\*\/prebuilds\/\*' -prune ! -name '\*-musl' -exec rm -rf \{\} \+/,
  );
});

test("init-samba writes the LAN address where smbctl reads it", () => {
  const path = "/run/sambadrome-network/lan-address";
  assert.ok(read("rootfs/etc/s6-overlay/scripts/init-samba").includes(path));
  assert.ok(read("rootfs/usr/local/bin/smbctl").includes(path));
});

test("smbctl reads the storages where init-samba writes them", () => {
  const path = "/run/sambadrome-storage/names";
  assert.ok(read("rootfs/usr/local/bin/smbctl").includes(path));
  assert.ok(read("rootfs/etc/s6-overlay/scripts/init-samba").includes(path));
});

test("init-samba writes the storages, and does not create /shares", () => {
  const init = read("rootfs/etc/s6-overlay/scripts/init-samba");
  assert.ok(init.includes("/run/sambadrome-storage/names"));
  const mkdir = init.split("\n").find((line) => line.startsWith("mkdir -p "));
  assert.ok(mkdir);
  assert.doesNotMatch(mkdir, /\/shares/);
});

test("wsdd runs without root, and is not in the services that always start", () => {
  const run = read("rootfs/etc/s6-overlay/discovery/wsdd/run");
  assert.ok(run.startsWith("#!/bin/sh"));
  assert.ok(run.includes("s6-setuidgid wsdd"));
  assert.equal(read("rootfs/etc/s6-overlay/discovery/wsdd/type").trim(), "longrun");
  assert.equal(read("rootfs/etc/s6-overlay/discovery/wsdd/dependencies.d/init-samba"), "");
  assert.ok(!existsSync(join(root, "rootfs/etc/s6-overlay/s6-rc.d/wsdd")));
  assert.ok(!existsSync(join(root, "rootfs/etc/s6-overlay/user-bundles.d/user/contents.d/wsdd")));
});

test("the stage2 hook adds the discovery services", () => {
  assert.ok(
    read("rootfs/etc/s6-overlay/scripts/stage2-hook").startsWith("#!/command/with-contenv sh"),
  );
  assert.ok(dockerfile.includes("ENV S6_STAGE2_HOOK=/etc/s6-overlay/scripts/stage2-hook"));
});

test("avahi runs from the discovery folder and announces only SMB", () => {
  const dir = "rootfs/etc/s6-overlay/discovery/avahi";
  assert.ok(read(`${dir}/run`).startsWith("#!/bin/sh"));
  assert.equal(read(`${dir}/type`).trim(), "longrun");
  assert.equal(read(`${dir}/dependencies.d/init-samba`), "");
  assert.ok(!existsSync(join(root, "rootfs/etc/s6-overlay/s6-rc.d/avahi")));
  assert.ok(!existsSync(join(root, "rootfs/etc/s6-overlay/user-bundles.d/user/contents.d/avahi")));
  assert.deepEqual(readdirSync(join(root, "rootfs/etc/avahi/services")), ["smb.service"]);
  const service = read("rootfs/etc/avahi/services/smb.service");
  assert.deepEqual(service.match(/<type>[^<]*<\/type>/g), ["<type>_smb._tcp</type>"]);
  assert.ok(service.includes("<port>445</port>"));
  assert.ok(
    dockerfile.includes("rm /etc/avahi/services/ssh.service /etc/avahi/services/sftp-ssh.service"),
  );
  const init = read("rootfs/etc/s6-overlay/scripts/init-samba");
  assert.ok(init.includes("publish-addresses=no"));
  assert.ok(init.includes("allow-interfaces=$interface"));
});

test("the health check is made executable and asks for a file that is served", () => {
  const script = read("rootfs/usr/local/bin/healthcheck");
  assert.ok(script.startsWith("#!/bin/sh\n"));
  assert.ok(script.includes("/public/logo.svg"));
  assert.ok(existsSync(join(root, "public/logo.svg")));
  assert.ok(dockerfile.includes("/usr/local/bin/healthcheck \\"));
  assert.ok(
    dockerfile.includes(
      'HEALTHCHECK --interval=30s --timeout=15s --start-period=60s --retries=3 CMD ["/usr/local/bin/healthcheck"]',
    ),
  );
});

test("the web UI and the command line have more threads for disks that do not answer", () => {
  for (const file of [
    "rootfs/etc/s6-overlay/s6-rc.d/webui/run",
    "rootfs/usr/local/bin/sambadrome",
  ]) {
    assert.match(read(file), /^export UV_THREADPOOL_SIZE=8\r?$/m, file);
  }
});
