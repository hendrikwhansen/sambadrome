import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { runInImage, Stack } from "./harness.ts";

const stack = new Stack();
const base = renderSmbConf(emptyConfig());
const lastGlobalLine = "   fruit:veto_appledouble = no\n";
const minProtocol = "   server min protocol = SMB2_02\n";

before(() => stack.up());
after(() => stack.destroy());

const share = (...lines: string[]): string =>
  `\n[docs]\n   path = /shares/docs\n   read only = yes\n   valid users = alice\n${lines.map((l) => `${l}\n`).join("")}`;

const on = "   fruit:time machine = yes";
const max = "   fruit:time machine max size = ";
const limit = `${max}500000000000`;

async function smbConf(): Promise<string> {
  const result = await stack.samba("cat", "/etc/samba/smb.conf");
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

describe("smbctl apply", () => {
  it("installs a valid candidate", async () => {
    const candidate = `${base}\n[docs]\n   path = /shares/docs\n   comment = Dokumenter æøå; ok\n   browseable = yes\n   read only = yes\n   valid users = alice\n`;
    const result = await stack.smbctl(candidate, "apply");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await smbConf(), candidate);
  });

  it("accepts a Time Machine share as Sambadrome writes it", async () => {
    // 500 GB last, so that its file is the one that testparm reads.
    let candidate = "";
    for (const timeMachineGB of [1, 1_000_000, 500]) {
      candidate = renderSmbConf({
        ...emptyConfig(),
        shares: [
          {
            name: "Mac",
            path: "mac",
            comment: "",
            browseable: true,
            readOnly: false,
            access: [{ user: "alice", level: "rw" }],
            timeMachineGB,
          },
        ],
      });
      const result = await stack.smbctl(candidate, "apply");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await smbConf(), candidate);
    }
    const read = await stack.samba("testparm", "-s", "/etc/samba/smb.conf");
    assert.equal(read.code, 0, read.stderr);
    const section = read.stdout.slice(read.stdout.indexOf("[Mac]"));
    assert.match(section, /^\tfruit:time machine = yes$/m);
    assert.match(section, /^\tfruit:time machine max size = 500000000000$/m);
    assert.doesNotMatch(read.stderr, /fruit/i);
  });

  describe("refuses", () => {
    const withShare = (text: string): string => base + text;
    const cases: [string, () => string, RegExp?][] = [
      ["an empty candidate", () => ""],
      ["a candidate without the last line of [global]", () => base.replace(lastGlobalLine, "")],
      [
        "an extra line in [global]",
        () => base.replace(lastGlobalLine, `${lastGlobalLine}   x = y\n`),
      ],
      ...["NT1", "SMB2_10", "SMB3"].map((value): [string, () => string, RegExp] => [
        `server min protocol = ${value}`,
        () => base.replace(minProtocol, `   server min protocol = ${value}\n`),
        /unexpected \[global\] section/,
      ]),
      [
        "[global] without server min protocol",
        () => base.replace(minProtocol, ""),
        /unexpected \[global\] section/,
      ],
      [
        "server min protocol twice",
        () => base.replace(minProtocol, `${minProtocol}${minProtocol}`),
        /unexpected \[global\] section/,
      ],
      [
        "map to guest = Bad User",
        () => base.replace("map to guest = never", "map to guest = Bad User"),
        /unexpected \[global\] section/,
      ],
      ["guest ok in a share", () => withShare(share("   guest ok = yes")), /setting not allowed/],
      ["a root preexec line", () => withShare(share("   root preexec = id"))],
      ["a second [global] section", () => withShare("\n[global]\n   workgroup = X\n")],
      ["a share without valid users", () => withShare("\n[docs]\n   path = /shares/docs\n")],
      [
        "an empty valid users",
        () => withShare("\n[docs]\n   path = /shares/docs\n   valid users = \n"),
      ],
      [
        "valid users = @wheel",
        () => withShare("\n[docs]\n   path = /shares/docs\n   valid users = @wheel\n"),
      ],
      [
        "the same share twice with different case",
        () => withShare(`${share()}${share().replace("[docs]", "[DOCS]")}`),
      ],
      [
        "the path /shares/../etc",
        () => withShare(share().replace("/shares/docs", "/shares/../etc")),
      ],
      ["the path /etc", () => withShare(share().replace("/shares/docs", "/etc"))],
      [
        "a path that Samba would read as /shares/..",
        () => withShare(share().replace("/shares/docs", "/shares/.. ")),
        /invalid path/,
      ],
      ["a comment that ends in a backslash", () => withShare(share("   comment = abc\\"))],
      [
        "a line that ends in a carriage return",
        () => withShare(share("   comment = abc\r")),
        /control characters/,
      ],
      ["a candidate over 1 MiB", () => base + "\n".repeat(1024 * 1024), /too large/],
      ...[
        "",
        "rubbish",
        "1.5T",
        "500",
        "500G",
        "0500000000000",
        "0",
        "-1000000000",
        "1000001000000000",
        "10000000000000000",
        "500000000000 1",
        "500000000000 ",
        "500000000000\n   root preexec = id",
      ].map((value): [string, () => string] => [
        `the Time Machine limit ${JSON.stringify(value)}`,
        () => withShare(share(on, `${max}${value}`)),
      ]),
      ["a limit without Time Machine", () => withShare(share(limit)), /a limit without/],
      [
        "a limit without Time Machine after a share with Time Machine",
        () => withShare(`${share(on)}${share(limit).replace("[docs]", "[other]")}`),
        /a limit without/,
      ],
      ["Time Machine twice", () => withShare(share(on, limit, on, limit)), /used twice/],
      ["Time Machine twice without a limit", () => withShare(share(on, on)), /used twice/],
      [
        "fruit:time machine = no",
        () => withShare(share("   fruit:time machine = no")),
        /not allowed/,
      ],
      ["two limits", () => withShare(share(on, limit, limit)), /invalid limit/],
      [
        "fruit:time machine = no with a limit",
        () => withShare(share("   fruit:time machine = no", limit)),
        /not allowed/,
      ],
    ];
    for (const [name, make, reason] of cases) {
      it(name, async () => {
        const before = await smbConf();
        const result = await stack.smbctl(make(), "apply");
        assert.equal(result.code, 2, result.stderr);
        assert.match(result.stderr, /^smbctl: /m);
        if (reason) assert.match(result.stderr, reason);
        assert.equal(await smbConf(), before);
      });
    }

    it("a path below a link that leads out of /shares", async () => {
      const prepare = await stack.samba("ln", "-s", "/etc", "/shares/link");
      assert.equal(prepare.code, 0, prepare.stderr);
      try {
        const before = await smbConf();
        const result = await stack.smbctl(
          base + share().replace("/shares/docs", "/shares/link/x"),
          "apply",
        );
        assert.equal(result.code, 2, result.stderr);
        assert.equal(await smbConf(), before);
      } finally {
        await stack.samba("rm", "-f", "/shares/link");
      }
    });
  });

  it("keeps the old file when testparm rejects the new one", async () => {
    const before = await smbConf();
    const prepare = await stack.samba(
      "sh",
      "-c",
      "cp -p /usr/bin/testparm /usr/bin/testparm.real && printf '#!/bin/sh\\nexit 1\\n' > /usr/bin/testparm && chmod 755 /usr/bin/testparm",
    );
    assert.equal(prepare.code, 0, prepare.stderr);
    try {
      const result = await stack.smbctl(
        `${base}\n[other]\n   path = /shares/other\n   valid users = alice\n`,
        "apply",
      );
      assert.equal(result.code, 1, result.stderr);
      assert.equal(await smbConf(), before);
    } finally {
      const restore = await stack.samba("mv", "-f", "/usr/bin/testparm.real", "/usr/bin/testparm");
      assert.equal(restore.code, 0, restore.stderr);
    }
  });

  it("refuses a share when no storage is mounted", async () => {
    const script =
      "test ! -e /shares && mkdir -p /run/sambadrome-storage && : > /run/sambadrome-storage/names && timeout 20 /usr/local/bin/smbctl apply";
    const result = await runInImage(script, base + share());
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /^smbctl: there is no storage 'shares'$/m);
  });

  it("fails when the file with the storages is missing", async () => {
    const script =
      "test ! -e /run/sambadrome-storage/names && timeout 20 /usr/local/bin/smbctl apply";
    const result = await runInImage(script, base + share());
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, /^smbctl: could not read \/run\/sambadrome-storage\/names$/m);
  });

  it("accepts Time Machine without a limit, also before another share", async () => {
    const share = { comment: "", browseable: true, readOnly: false, access: [] };
    const candidate = renderSmbConf({
      ...emptyConfig(),
      shares: [
        { ...share, name: "Mac", path: "mac", timeMachine: true },
        { ...share, name: "Data", path: "data" },
      ],
    });
    assert.doesNotMatch(candidate, /max size/);
    const result = await stack.smbctl(candidate, "apply");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await smbConf(), candidate);
  });

  it("writes Avahi's file for the visible Time Machine shares, also with discovery off", async () => {
    const folder = "/etc/avahi/services";
    const file = `${folder}/timemachine.service`;
    const machine = (name: string, browseable: boolean) => ({
      name,
      path: name,
      comment: "",
      browseable,
      readOnly: false,
      access: [],
      timeMachineGB: 500,
    });
    const candidate = renderSmbConf({
      ...emptyConfig(),
      shares: [
        machine("Secret", false),
        machine("Mac", true),
        {
          name: "Endless",
          path: "Endless",
          comment: "",
          browseable: true,
          readOnly: false,
          access: [],
          timeMachine: true,
        },
      ],
    });
    const result = await stack.smbctl(candidate, "apply");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, "");
    const stat = await stack.samba("stat", "-c", "%a %U", file);
    assert.equal(stat.stdout.trim(), "644 root", stat.stderr);
    const written = (await stack.samba("cat", file)).stdout;
    assert.deepEqual(written.match(/dk\d+=adVN=[^,]*/g), ["dk0=adVN=Mac", "dk1=adVN=Endless"]);
    assert.doesNotMatch(written, /Secret/);

    const refused = await stack.smbctl(candidate.replace("[Mac]", "[No Mac]"), "apply");
    assert.equal(refused.code, 2, refused.stderr);
    assert.equal((await stack.samba("cat", file)).stdout, written);
    const list = (await stack.samba("ls", "-A", folder)).stdout.split("\n").filter(Boolean);
    assert.deepEqual(list.sort(), ["smb.service", "timemachine.service"]);
  });

  it("leaves no temporary files in /etc/samba", async () => {
    const result = await stack.samba("ls", "/etc/samba");
    assert.deepEqual(result.stdout.split("\n").filter(Boolean).sort(), ["smb.conf"]);
  });
});

describe("smbctl apply with a LAN address", () => {
  const file = "/run/sambadrome-network/lan-address";
  const binding = (...values: string[]): string =>
    base + values.map((value) => `   interfaces = ${value}\n`).join("") + only;
  const only = "   bind interfaces only = yes\n";
  let address = "";

  before(async () => {
    address = (await stack.samba("hostname", "-i")).stdout.trim();
    assert.match(address, /^\d+\.\d+\.\d+\.\d+$/);
  });

  async function refused(
    candidate: string,
    code = 2,
    reason = /unexpected \[global\] section|setting outside a share|incomplete/,
  ) {
    const before = await smbConf();
    const result = await stack.smbctl(candidate, "apply");
    assert.equal(result.code, code, `${result.stderr}\n${candidate}`);
    assert.match(result.stderr, reason);
    assert.equal(await smbConf(), before);
  }

  it("refuses a binding when there is no LAN address", async () => {
    await refused(binding(address));
    await refused(base + only);
    await refused(`${base}   interfaces = ${address}\n`);
  });

  describe("with the address written by root", () => {
    before(async () => {
      const script = `mkdir -p ${file.replace(/\/[^/]*$/, "")} && echo ${address} > ${file}`;
      assert.equal((await stack.samba("sh", "-c", script)).code, 0);
    });
    after(() => stack.samba("rm", "-rf", "/run/sambadrome-network"));

    it("accepts exactly that address, and the shares after it", async () => {
      const candidate = renderSmbConf(emptyConfig(), { lanAddress: address }) + share();
      const result = await stack.smbctl(candidate, "apply");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await smbConf(), candidate);
    });

    it("refuses everything else", async () => {
      for (const candidate of [
        base,
        base + share(),
        binding("192.168.1.11"),
        binding("0.0.0.0"),
        binding("eth0"),
        binding(`${address}/24`),
        binding(`${address} 192.168.1.11`),
        binding(address, "192.168.1.11"),
        binding(""),
        `${base}   interfaces = ${address}\n`,
        base + only,
        `${base}   interfaces = ${address}\n   bind interfaces only = no\n`,
        `${base}${only}   interfaces = ${address}\n`,
        `${binding(address)}   root preexec = id\n`,
        `${binding(address)}   interfaces = 0.0.0.0\n`,
      ]) {
        await refused(candidate);
      }
    });

    it("fails when the file does not hold an address", async () => {
      for (const text of [
        "",
        "eth0",
        `${address} 0.0.0.0`,
        `${address}\n0.0.0.0`,
        ".",
        "999",
        "1.2.3",
        "1.2.3.4.5",
        "999.1.1.1",
        "1..2.3",
        ".1.2.3",
        "1.2.3.",
        "1.2.3.1000",
      ]) {
        await stack.sambaInput(text, "sh", "-c", `cat > ${file}`);
        await refused(binding(text), 1, /does not hold an IPv4 address/);
      }
    });
  });
});

describe("smbctl sync-users", () => {
  const accounts = async (): Promise<string> =>
    (await stack.samba("awk", "-F:", '$4 == 64001 { print $1 ":" $7 }', "/etc/passwd")).stdout;

  it("creates and removes accounts", async () => {
    const created = await stack.smbctl("alice enabled\ntv disabled\n", "sync-users");
    assert.equal(created.code, 0, created.stderr);
    assert.match(created.stderr, /warning: .*alice.*no Samba password/);
    assert.match(created.stderr, /warning: .*tv.*no Samba password/);
    const list = (await accounts()).split("\n").filter(Boolean).sort();
    assert.deepEqual(list, ["alice:/sbin/nologin", "tv:/sbin/nologin"]);

    const removed = await stack.smbctl("alice enabled\n", "sync-users");
    assert.equal(removed.code, 0, removed.stderr);
    assert.equal((await stack.samba("id", "tv")).code, 1);
    assert.equal((await stack.samba("id", "alice")).code, 0);
  });

  it("changes nothing when a later line is refused", async () => {
    const before = await accounts();
    assert.match(before, /^alice:/m);
    for (const line of ["root enabled", "bob maybe", "-x enabled"]) {
      const result = await stack.smbctl(`bob enabled\n${line}\n`, "sync-users");
      assert.equal(result.code, 2, result.stderr);
      assert.equal(await accounts(), before, line);
    }
  });

  it("replaces the account when only the case of the name has changed", async () => {
    const result = await stack.smbctl("ALICE enabled\n", "sync-users");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await accounts(), "ALICE:/sbin/nologin\n");
  });

  it("refuses the same name twice with different case", async () => {
    const result = await stack.smbctl("bob enabled\nBob enabled\n", "sync-users");
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /listed twice/);
  });

  for (const input of ["root enabled\n", "webui enabled\n", "-x enabled\n", "alice maybe\n"]) {
    it(`refuses ${JSON.stringify(input)}`, async () => {
      const result = await stack.smbctl(input, "sync-users");
      assert.equal(result.code, 2, result.stderr);
    });
  }
});

describe("smbctl usage", () => {
  it("refuses no arguments", async () => {
    assert.equal((await stack.smbctl("")).code, 2);
  });
  it("refuses an unknown command", async () => {
    assert.equal((await stack.smbctl("", "nope")).code, 2);
  });
  it("refuses an extra argument", async () => {
    assert.equal((await stack.smbctl("", "apply", "extra")).code, 2);
  });
});
