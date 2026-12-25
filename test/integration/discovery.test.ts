import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { LanStack, SMBCTL_SOCKET, waitFor } from "./harness.ts";

// These always run.
const SERVICES = ["s6-linux-init-shutdownd", "s6rc-fdholder", "s6rc-oneshot-runner", "smbctl"];

async function services(stack: LanStack): Promise<string[]> {
  const list = (await stack.samba("ls", "/run/service")).stdout.split("\n").filter(Boolean);
  return list.filter((name) => !SERVICES.includes(name)).sort();
}

/** The user and process ID of the first process whose command line matches. */
async function processOf(stack: LanStack, pattern: string): Promise<{ user: string; pid: string }> {
  const pid = (await stack.samba("pgrep", "-o", "-f", pattern)).stdout.trim();
  const user = (await stack.samba("stat", "-c", "%U", `/proc/${pid}`)).stdout.trim();
  return { user, pid };
}

const WSDD = "^python3 /usr/bin/wsdd";
const AVAHI = "^avahi-daemon: running";
const SMBD = "^smbd --foreground";

const SERVICE = "/etc/avahi/services/timemachine.service";

/** Runs the sambadrome command in the container and expects it to succeed. */
async function sambadrome(stack: LanStack, ...args: string[]): Promise<void> {
  const result = await stack.samba("sambadrome", ...args);
  assert.equal(result.code, 0, result.stderr);
}

describe("DISCOVERY=wsd", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "wsd", TEST_SERVER_NAME: "Test-NAS" });
  const found = () => stack.probe("neighbour", "wsd");
  const expected = [`${stack.address} Test-NAS/Workgroup:WORKGROUP`];

  before(async () => {
    await stack.up();
    await waitFor("wsdd", async () => (await found()).length > 0);
  });
  after(() => stack.destroy());

  it("shows the server to the LAN only", async () => {
    assert.deepEqual(await found(), expected);
    assert.deepEqual(await stack.probe("stranger", "wsd"), []);
  });

  it("logs what the server announces", async () => {
    assert.match(
      await stack.logs(),
      /network discovery is on: the server announces itself as Test-NAS with WS-Discovery \(Windows\)/,
    );
  });

  it("runs only wsdd, without root, on the LAN address and its multicast group", async () => {
    assert.deepEqual(await services(stack), ["smbd", "webui", "wsdd"]);
    assert.equal((await processOf(stack, WSDD)).user, "wsdd");
    const listening = await stack.listening();
    for (const port of ["tcp X:445", "tcp X:8080", "tcp X:5357", "udp X:3702"]) {
      assert.ok(listening.includes(port.replace("X", stack.address)), `${port} in ${listening}`);
    }
    for (const line of listening) {
      const own = line.includes(` ${stack.address}:`) || line === "udp 239.255.255.250:3702";
      assert.ok(own, line);
    }
  });

  it("starts wsdd again when it stops, and smbd keeps running", async () => {
    const smbd = await processOf(stack, SMBD);
    const wsdd = await processOf(stack, WSDD);
    await stack.samba("kill", "-9", wsdd.pid);
    await waitFor("a new wsdd", async () => {
      const { pid } = await processOf(stack, WSDD);
      return pid !== "" && pid !== wsdd.pid;
    });
    await waitFor("wsdd to answer", async () => (await found()).length > 0);
    assert.deepEqual(await processOf(stack, SMBD), smbd);
  });

  it("still works after a restart", async () => {
    await stack.restart();
    await waitFor("wsdd", async () => (await found()).length > 0);
    assert.deepEqual(await found(), expected);
  });

  it("does not announce a Time Machine share with mDNS", async () => {
    await sambadrome(stack, "share", "add", "Mac", "--time-machine", "500");
    assert.deepEqual(await stack.probe("neighbour", "browse", "_adisk._tcp.local"), []);
  });
});

describe("DISCOVERY=all", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "all", TEST_SERVER_NAME: "Test-NAS" });
  const browse = () => stack.probe("neighbour", "browse", "_smb._tcp.local");
  const expected = () => [
    "Test-NAS._smb._tcp.local SRV 445 Test-NAS.local",
    `Test-NAS.local A ${stack.address}`,
    "_smb._tcp.local PTR Test-NAS._smb._tcp.local",
  ];

  before(async () => {
    await stack.up();
    await waitFor("avahi", async () => (await browse()).length > 0);
  });
  after(() => stack.destroy());

  it("announces only SMB, to the LAN only", async () => {
    assert.deepEqual(await browse(), expected());
    assert.deepEqual(await stack.probe("neighbour", "browse", "_services._dns-sd._udp.local"), [
      "_services._dns-sd._udp.local PTR _smb._tcp.local",
    ]);
    assert.deepEqual(await stack.probe("stranger", "browse", "_smb._tcp.local"), []);
    assert.deepEqual(await stack.probe("neighbour", "wsd"), [
      `${stack.address} Test-NAS/Workgroup:WORKGROUP`,
    ]);
  });

  it("runs both daemons without root", async () => {
    assert.deepEqual(await services(stack), ["avahi", "smbd", "webui", "wsdd"]);
    assert.equal((await processOf(stack, AVAHI)).user, "avahi");
    assert.equal((await processOf(stack, WSDD)).user, "wsdd");
    const elsewhere = (await stack.listening()).filter(
      (line) => !line.includes(` ${stack.address}:`),
    );
    assert.deepEqual(elsewhere, ["udp 0.0.0.0:5353", "udp 239.255.255.250:3702"]);
  });

  it("announces only the LAN address when the interface has another one", async () => {
    const second = stack.address.replace(/\d+$/, (last) => String(Number(last) + 2));
    const links = (await stack.samba("ip", "-4", "-o", "addr")).stdout;
    const device = links.split("\n").find((line) => line.includes(` ${stack.address}/`));
    const name = device?.split(/\s+/)[1] ?? "";
    const add = ["ip", "addr", "add", `${second}/28`, "dev", name];
    const added = await stack.compose(["exec", "-T", "--privileged", "samba", ...add]);
    assert.equal(added.code, 0, added.stderr);
    // Avahi notices a new address after about 3 seconds. Asking sooner passes even when
    // it would announce the new address too (publish-addresses=yes).
    await new Promise((resolve) => setTimeout(resolve, 5000));
    assert.deepEqual(await stack.probe("neighbour", "address", "Test-NAS.local"), [
      `Test-NAS.local A ${stack.address}`,
    ]);
  });

  it("starts Avahi again when it is killed", async () => {
    const { pid } = await processOf(stack, AVAHI);
    await stack.samba("kill", "-9", pid);
    await waitFor("a new avahi-daemon", async () => {
      const now = (await processOf(stack, AVAHI)).pid;
      return now !== "" && now !== pid;
    });
    await waitFor("avahi to answer", async () => (await browse()).length > 0);
    assert.deepEqual(await browse(), expected());
  });

  describe("Time Machine shares", () => {
    const adisk = () => stack.probe("neighbour", "browse", "_adisk._tcp.local");
    const disks = async () => (await adisk()).filter((line) => line.includes(" TXT dk"));
    const disk = (number: number, name: string) =>
      `Test-NAS._adisk._tcp.local TXT dk${number}=adVN=${name},adVF=0x82`;
    const both = [disk(0, "Mac"), disk(1, "Mac2")];

    /** Waits until exactly these disks are announced, and SMB still is. */
    async function announced(expectedDisks: string[]): Promise<void> {
      const wanted = JSON.stringify(expectedDisks);
      await waitFor(wanted, async () => JSON.stringify(await disks()) === wanted);
      await waitFor("SMB", async () => (await browse()).length > 0);
      assert.deepEqual(await browse(), expected());
    }

    /** The lines with a disk in the file, which is written when a command returns. */
    async function inFile(): Promise<string[]> {
      const result = await stack.samba("cat", SERVICE);
      assert.equal(result.code, 0, result.stderr);
      return result.stdout.split("\n").filter((line) => line.includes(">dk"));
    }

    const exists = async () => (await stack.samba("test", "-e", SERVICE)).code === 0;

    it("announces nothing for an ordinary share", async () => {
      const added = await stack.sambaInput(
        "a-long-password\n",
        "sambadrome",
        "user",
        "add",
        "alice",
      );
      assert.equal(added.code, 0, added.stderr);
      await sambadrome(stack, "share", "add", "Plain");
      await sambadrome(stack, "access", "grant", "Plain", "alice", "rw");
      assert.equal(await exists(), false);
      assert.deepEqual(await adisk(), []);
      await announced([]);
    });

    it("announces a new Time Machine share, and no other share or user", async () => {
      await sambadrome(stack, "share", "add", "Mac", "--time-machine", "500");
      await announced([disk(0, "Mac")]);
      const answer = await adisk();
      for (const line of [
        "Test-NAS._adisk._tcp.local SRV 9 Test-NAS.local",
        "Test-NAS._adisk._tcp.local TXT sys=waMa=0,adVF=0x100",
      ]) {
        assert.ok(answer.includes(line), `${line} in ${answer}`);
      }
      assert.doesNotMatch(answer.join("\n"), /Plain|alice/);
    });

    it("leaves out a hidden share until it is shown", async () => {
      await sambadrome(stack, "share", "add", "Mac2", "--time-machine", "100", "--hidden");
      const lines = await inFile();
      assert.equal(lines.length, 1);
      assert.match(lines[0] ?? "", />dk0=adVN=Mac,/);
      assert.doesNotMatch((await stack.samba("cat", SERVICE)).stdout, /Mac2/);
      await announced([disk(0, "Mac")]);

      await sambadrome(stack, "share", "edit", "Mac2", "--visible");
      await announced(both);

      await sambadrome(stack, "share", "edit", "Mac2", "--hidden");
      await announced([disk(0, "Mac")]);
    });

    it("follows when an existing share gets Time Machine and loses it", async () => {
      await sambadrome(stack, "share", "edit", "Plain", "--time-machine", "no-limit");
      // In the order of the shares.
      await announced([disk(0, "Plain"), disk(1, "Mac")]);

      await sambadrome(stack, "share", "edit", "Plain", "--time-machine", "off");
      await announced([disk(0, "Mac")]);
    });

    it("leaves the file alone when only a limit changes", async () => {
      const state = async () => (await stack.samba("stat", "-c", "%i %y %z", SERVICE)).stdout;
      const before = await state();
      assert.notEqual(before, "");
      await sambadrome(stack, "share", "edit", "Mac", "--time-machine", "600");
      assert.equal(await state(), before);
    });

    it("announces them after a restart, to the LAN only", async () => {
      await stack.restart();
      await announced([disk(0, "Mac")]);
      assert.deepEqual(await stack.probe("stranger", "browse", "_adisk._tcp.local"), []);
    });

    it("announces nothing when they are deleted", async () => {
      await sambadrome(stack, "share", "del", "Mac2");
      await sambadrome(stack, "share", "del", "Mac");
      assert.equal(await exists(), false);
      await waitFor("no disks", async () => (await adisk()).length === 0);
      await announced([]);
    });

    /**
     * Applies two versions of smb.conf within one second, after one that is announced. Returns when
     * Avahi's file was written each time, in whole seconds.
     */
    async function applyWithinOneSecond(
      announcedFirst: string,
      then: string,
      last: string,
    ): Promise<string[]> {
      const script = `apply() { printf %s "$1" | s6-sudo -e ${SMBCTL_SOCKET} apply; }
apply "$1"
second=$(date +%s)
while [ "$(date +%s)" = "$second" ]; do sleep 0.01; done
apply "$2"
stat -c %Z ${SERVICE}
# Time for Avahi to read the first of the two.
sleep 0.2
apply "$3"
stat -c %Z ${SERVICE}`;
      const command = ["sh", "-ec", script, "sh", announcedFirst, then, last];
      const result = await stack.compose(["exec", "-T", "-u", "webui", "samba", ...command]);
      assert.equal(result.code, 0, result.stderr);
      return result.stdout.trim().split("\n");
    }

    it("announces the last of two changes within one second", async () => {
      for (const name of ["Mac", "Mac2", "Mac3"]) {
        await sambadrome(stack, "share", "add", name, "--time-machine", "100");
      }
      const all = [...both, disk(2, "Mac3")];
      await announced(all);

      const original = (await stack.samba("cat", "/etc/samba/smb.conf")).stdout;
      const hide = (smbConf: string, name: string) =>
        smbConf.replace(new RegExp(`(\\[${name}\\]\n(?: {3}.*\n)*? {3}browseable = )yes`), "$1no");
      // Mac3 is hidden, and right after that Mac2 is deleted.
      const hidden = hide(original, "Mac3");
      const deleted = hidden.replace(/\[Mac2\]\n(?: {3}.*\n)*\n?/, "");
      assert.notEqual(hidden, original);
      assert.doesNotMatch(deleted, /Mac2/);

      let times: string[] = [];
      for (let attempt = 0; attempt < 5; attempt++) {
        times = await applyWithinOneSecond(original, hidden, deleted);
        if (times[0] === times[1]) break;
        await announced([disk(0, "Mac")]);
      }
      assert.equal(times[0], times[1], "the two changes were not made within one second");
      await announced([disk(0, "Mac")]);

      for (const name of ["Mac", "Mac2", "Mac3"]) {
        await sambadrome(stack, "share", "del", name);
      }
      assert.equal(await exists(), false);
    });

    it("writes a later time than the file it replaces, also when the clock was set back", async () => {
      await sambadrome(stack, "share", "add", "Mac", "--time-machine", "500");
      await announced([disk(0, "Mac")]);
      const ahead = "4000000000";
      assert.equal((await stack.samba("touch", "-d", `@${ahead}`, SERVICE)).code, 0);
      await sambadrome(stack, "share", "add", "Mac2", "--time-machine", "100");
      const time = (await stack.samba("stat", "-c", "%Y", SERVICE)).stdout.trim();
      assert.equal(time, String(Number(ahead) + 1));
      await announced(both);
      await sambadrome(stack, "share", "del", "Mac2");
      await sambadrome(stack, "share", "del", "Mac");
    });

    /** Puts a program before the real one in smbctl's PATH, which fails on Avahi's file. */
    async function breakProgram(
      name: "mktemp" | "mv" | "rm" | "stat" | "touch",
      argument: string,
    ): Promise<void> {
      const script = `printf '%s\\n' '#!/bin/sh' \\
  'case "$*" in ${argument}) echo "${name} made to fail" >&2; exit 1 ;; esac' \\
  'exec /bin/${name} "$@"' >/usr/sbin/${name} && chmod 0755 /usr/sbin/${name}`;
      const result = await stack.samba("sh", "-ec", script);
      assert.equal(result.code, 0, result.stderr);
    }

    const mendProgram = async (name: string) => {
      assert.equal((await stack.samba("rm", "-f", `/usr/sbin/${name}`)).code, 0);
    };

    /** Hides Mac2 while Avahi's file cannot be replaced. Returns what was written to stderr. */
    async function hideWithoutAnnouncing(): Promise<string> {
      const result = await stack.samba("sambadrome", "share", "edit", "Mac2", "--hidden");
      assert.equal(result.code, 0, result.stderr);
      const smbConf = (await stack.samba("cat", "/etc/samba/smb.conf")).stdout;
      assert.match(smbConf, /^\[Mac2\]\n(?: {3}.*\n)*? {3}browseable = no$/m);
      return result.stderr;
    }

    const folderList = async () => (await stack.samba("ls", "-A", "/etc/avahi/services")).stdout;

    /** Adds Mac and Mac2, and waits until both are announced. */
    async function addBoth(): Promise<void> {
      await sambadrome(stack, "share", "add", "Mac", "--time-machine", "500");
      await sambadrome(stack, "share", "add", "Mac2", "--time-machine", "100");
      await announced(both);
    }

    // "stat" and "touch" set the time of the new file. "touch" only runs when the file that is
    // replaced is not older than the new one, so it is given a time in the future.
    for (const [name, argument] of [
      ["mktemp", "*timemachine.service.*"],
      ["mv", "*/timemachine.service"],
      ["stat", "*timemachine.service*"],
      ["touch", "*timemachine.service.*"],
    ] as const) {
      it(`announces no Time Machine share when ${name} fails, rather than old names`, async () => {
        await addBoth();
        if (name === "touch") {
          assert.equal((await stack.samba("touch", "-d", "@4000000000", SERVICE)).code, 0);
        }
        await breakProgram(name, argument);
        try {
          const stderr = await hideWithoutAnnouncing();
          assert.match(stderr, /warning: Time Machine shares are not announced with mDNS/);
          assert.match(stderr, new RegExp(`${name} made to fail`));
          assert.equal(await exists(), false);
          assert.equal(await folderList(), "smb.service\n");
          await waitFor("no disks", async () => (await disks()).length === 0);
          await announced([]);
        } finally {
          await mendProgram(name);
        }
        await sambadrome(stack, "share", "del", "Mac2");
        await sambadrome(stack, "share", "del", "Mac");
      });
    }

    it("says that old names can still be announced when the file cannot be removed", async () => {
      await addBoth();
      await breakProgram("mv", "*/timemachine.service");
      await breakProgram("rm", "*/timemachine.service");
      try {
        const stderr = await hideWithoutAnnouncing();
        assert.match(
          stderr,
          /warning: the Time Machine shares could not be announced with mDNS, and old names can still be announced: .*mv made to fail.*rm made to fail/,
        );
        assert.equal(await folderList(), "smb.service\ntimemachine.service\n");
        assert.equal((await inFile()).length, 2);
      } finally {
        await mendProgram("mv");
        await mendProgram("rm");
      }
      await sambadrome(stack, "share", "del", "Mac2");
      await sambadrome(stack, "share", "del", "Mac");
      assert.equal(await exists(), false);
    });

    it("warns when the file cannot be written, and makes the change", async () => {
      const folder = "/etc/avahi/services";
      const warning = /warning: Time Machine shares are not announced with mDNS/;
      assert.equal((await stack.samba("mv", folder, `${folder}.away`)).code, 0);
      try {
        const added = await stack.samba(
          "sambadrome",
          "share",
          "add",
          "Mac3",
          "--time-machine",
          "100",
        );
        assert.equal(added.code, 0, added.stderr);
        assert.match(added.stderr, warning);
        assert.match((await stack.samba("cat", "/etc/samba/smb.conf")).stdout, /^\[Mac3\]$/m);

        await stack.restart();
        assert.match(await stack.logs(), new RegExp(`sambadrome: ${warning.source}`));
      } finally {
        await stack.samba("mv", `${folder}.away`, folder);
      }
    });
  });
});

describe("DISCOVERY=mdns", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "mdns", TEST_SERVER_NAME: "Test-NAS" });
  const browse = () => stack.probe("neighbour", "browse", "_smb._tcp.local");

  before(async () => {
    await stack.up();
    await waitFor("avahi", async () => (await browse()).length > 0);
  });
  after(() => stack.destroy());

  it("runs Avahi and not wsdd", async () => {
    assert.deepEqual(await services(stack), ["avahi", "smbd", "webui"]);
    assert.ok((await browse()).includes(`Test-NAS.local A ${stack.address}`));
    assert.deepEqual(await stack.probe("neighbour", "wsd"), []);
  });
});
