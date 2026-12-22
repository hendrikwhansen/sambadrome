import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { SMBCTL_SOCKET, Stack, startWithConfig } from "./harness.ts";

const stack = new Stack();

before(() => stack.up());
after(() => stack.destroy());

async function stat(path: string): Promise<string> {
  const result = await stack.samba("stat", "-c", "%u:%g %a", path);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.trim();
}

describe("startup with empty volumes", () => {
  it("runs smbd", async () => {
    assert.equal((await stack.samba("smbcontrol", "smbd", "ping")).code, 0);
  });

  it("writes no LAN address without LAN_IP", async () => {
    const result = await stack.samba("ls", "-A", "/run/sambadrome-network");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, "");
  });

  it("writes the empty configuration", async () => {
    const result = await stack.samba("cat", "/data/config/config.json");
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(emptyConfig())));
  });

  it("sets owners and modes", async () => {
    assert.equal(await stat("/data/config"), "64000:100 2750");
    assert.equal(await stat("/data/config/config.json"), "64000:100 640");
    assert.equal(await stat("/var/lib/samba"), "0:0 755");
    assert.equal(await stat("/var/lib/samba/private"), "0:0 700");
    assert.equal(await stat("/run/sambadrome"), "64000:64000 750");
  });

  it("locks down admin.json and session.key at every start", async () => {
    const write = await stack.samba(
      "sh",
      "-c",
      "cd /data/config && echo '{}' > admin.json && echo key > session.key && chmod 0644 admin.json session.key",
    );
    assert.equal(write.code, 0, write.stderr);
    try {
      await stack.restart();
      assert.equal(await stat("/data/config/admin.json"), "64000:100 600");
      assert.equal(await stat("/data/config/session.key"), "64000:100 600");
    } finally {
      await stack.samba("sh", "-c", "cd /data/config && unlink admin.json; unlink session.key");
    }
  });

  it("puts back the owner and mode of the audit log at every start", async () => {
    const write = await stack.samba(
      "sh",
      "-c",
      "cd /data/config && echo '{}' > audit.log && echo '{}' > audit.log.1 && chown 0:0 audit.log audit.log.1 && chmod 0600 audit.log audit.log.1",
    );
    assert.equal(write.code, 0, write.stderr);
    try {
      await stack.restart();
      assert.equal(await stat("/data/config/audit.log"), "64000:100 640");
      assert.equal(await stat("/data/config/audit.log.1"), "64000:100 640");
    } finally {
      await stack.samba("sh", "-c", "cd /data/config && unlink audit.log; unlink audit.log.1");
    }
  });

  it("leaves a file with a second name in /data/config as it is", async () => {
    const write = await stack.samba(
      "sh",
      "-c",
      "cd /data/config && echo x > other && chown 0:0 other && chmod 0600 other && ln other audit.log.1",
    );
    assert.equal(write.code, 0, write.stderr);
    try {
      await stack.restart();
      assert.equal(await stat("/data/config/other"), "0:0 600");
      assert.match(await stack.logs(), /audit\.log\.1 has more than one name/);
    } finally {
      await stack.samba("sh", "-c", "cd /data/config && unlink audit.log.1; unlink other");
    }
  });

  it("gives shareowner the configured IDs", async () => {
    assert.equal((await stack.samba("id", "-u", "shareowner")).stdout.trim(), "1234");
    assert.equal((await stack.samba("id", "-g", "shareowner")).stdout.trim(), "100");
  });

  it("lets only webui reach smbctl, and runs nothing else as root for it", async () => {
    assert.equal((await stack.smbctl("", "status")).code, 0);
    assert.equal((await stack.smbctl("", "id")).code, 2);
    for (const user of ["root", "wsdd", "shareowner"]) {
      const command = ["s6-sudo", "-e", SMBCTL_SOCKET, "status"];
      const result = await stack.compose(["exec", "-T", "-u", user, "samba", ...command]);
      assert.equal(result.code, 111, user);
      assert.equal(result.stdout, "", user);
    }
  });
});

describe("invalid settings", () => {
  const cases: [string, string, string][] = [
    ["PUID=0", "PUID=0", "PUID"],
    ["PUID=abc", "PUID=abc", "PUID"],
    ["PGID=64001", "PGID=64001", "PGID"],
    ["WEBUI_PORT=80", "WEBUI_PORT=80", "WEBUI_PORT"],
    ["LAN_IP=nas", "LAN_IP=nas", "LAN_IP must be"],
    [
      "a LAN_IP that the container does not have",
      "LAN_IP=192.168.1.10",
      "LAN_IP is 192\\.168\\.1\\.10.*network_mode: host",
    ],
    ["DISCOVERY=true", "DISCOVERY=true", "DISCOVERY must be one of"],
    ["discovery without LAN_IP", "DISCOVERY=wsd", "DISCOVERY needs LAN_IP"],
  ];
  for (const [name, setting, variable] of cases) {
    it(`refuses ${name}`, async () => {
      const result = await stack.compose([
        "run",
        "--rm",
        "-T",
        "--no-deps",
        "-e",
        setting,
        "samba",
      ]);
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, new RegExp(variable));
    });
  }
});

describe("an unusable config.json", () => {
  const cases: [string, string][] = [
    ["broken JSON", '{"version": 1, "shares": ['],
    ["a wrong version", '{"version": 2, "shares": [], "users": []}'],
    [
      "a share path that leaves /shares",
      JSON.stringify({
        version: 1,
        shares: [
          {
            name: "docs",
            path: "../etc",
            comment: "",
            browseable: true,
            readOnly: false,
            access: [],
          },
        ],
        users: [],
      }),
    ],
  ];
  for (const [name, text] of cases) {
    it(`stops the container and keeps the file: ${name}`, async () => {
      const own = new Stack();
      try {
        const result = await startWithConfig(own, text);
        assert.equal(result.code, 1, result.stderr);
        assert.match(result.stderr, /\/data\/config\/config\.json/);
        const after = await own.compose([
          "run",
          "--rm",
          "-T",
          "--no-deps",
          "--entrypoint",
          "cat",
          "samba",
          "/data/config/config.json",
        ]);
        assert.equal(after.stdout, text);
      } finally {
        await own.destroy();
      }
    });
  }
});
