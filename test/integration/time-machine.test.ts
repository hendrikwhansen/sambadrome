import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { infoPlists } from "../info-plists.ts";
import { Browser, Stack } from "./harness.ts";

const stack = new Stack();
const login = "alice%secret123";
/** 500 GB, 600 GB and 8 GB in blocks of 1024 bytes. */
const GB500 = 488_281_250;
const GB600 = 585_937_500;
const GB8 = 7_812_500;

/** Runs sambadrome the way "docker exec -i" does, with the password on stdin. */
const cli = (stdin: string, ...args: string[]) => stack.sambaInput(stdin, "sambadrome", ...args);

async function mustCli(...args: string[]) {
  const result = await cli("", ...args);
  assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
  return result;
}

/** The size of a share and the free space in it, in KiB, as a new connection sees them. */
async function space(share: string, on = stack): Promise<{ size: number; free: number }> {
  const result = await on.smb(share, login, "ls");
  const found = /(\d+) blocks of size 1024\. (\d+) blocks available/.exec(result.stdout);
  assert.ok(found, result.stdout + result.stderr);
  return { size: Number(found[1]), free: Number(found[2]) };
}

/** The size of the disk of /shares in KiB. */
async function diskSize(on = stack): Promise<number> {
  const df = await on.client("df", "-k", "/shares");
  assert.equal(df.code, 0, df.stderr);
  return Number(df.stdout.trim().split("\n").at(-1)?.split(/\s+/)[1]);
}

/** Makes a backup as Samba counts it: band files, here empty, of 1 GB each. */
async function backup(folder: string, bands: number, on = stack): Promise<void> {
  const script = `mkdir -p ${folder}/bands
for i in $(seq 0 ${bands - 1}); do touch ${folder}/bands/$i; done
printf '%s\\n' '<?xml version="1.0" encoding="UTF-8"?>' '<plist version="1.0">' '<dict>' \
  '<key>band-size</key>' '<integer>1000000000</integer>' '</dict>' '</plist>' > ${folder}/Info.plist
chown -R 1234:100 ${folder}`;
  const result = await on.client("sh", "-ec", script);
  assert.equal(result.code, 0, result.stderr);
}

before(async () => {
  await stack.up();
  const user = await cli("secret123\n", "user", "add", "alice");
  assert.equal(user.code, 0, user.stderr);
  for (const args of [["Mac", "--time-machine", "500"], ["Data"]]) {
    await mustCli("share", "add", ...args);
    await mustCli("access", "grant", args[0] ?? "", "alice", "rw");
  }
});
after(() => stack.destroy());

describe("a Time Machine share", () => {
  it("has the limit as its size, less the backups in it", async () => {
    assert.deepEqual(await space("Mac"), { size: GB500, free: GB500 });
    await backup("/shares/Mac/Mac.sparsebundle", 10);
    assert.deepEqual(await space("Mac"), { size: GB500, free: 478_515_625 });
  });

  it("reads an unusual Info.plist as Sambadrome does", async () => {
    const info = "/shares/Mac/Mac.sparsebundle/Info.plist";
    const write = async (text: string) => {
      const encoded = Buffer.from(text).toString("base64");
      const result = await stack.client("sh", "-ec", `echo ${encoded} | base64 -d > ${info}`);
      assert.equal(result.code, 0, result.stderr);
    };
    const original = (await stack.client("cat", info)).stdout;
    const free: Record<string, number> = {};
    const expected: Record<string, number> = {};
    for (const { title, text, bandSize = 0 } of infoPlists) {
      await write(text);
      free[title] = (await space("Mac")).free;
      // The backup has 10 bands.
      expected[title] = Math.floor((500_000_000_000 - 10 * bandSize) / 1024);
    }
    await write(original);
    assert.deepEqual(free, expected);
  });

  it("gets a new limit for new connections, and nobody is disconnected", async () => {
    const connected = await stack.connect("Mac", login);
    try {
      const edit = await mustCli("share", "edit", "Mac", "--time-machine", "600");
      assert.match(edit.stderr, /note: .*'Mac' see the new size when they have reconnected/);
      assert.equal((await space("Mac")).size, GB600);
      assert.ok(await connected.canWrite("Mac"));
    } finally {
      connected.close();
    }
  });

  it("has no free space when the limit is below what the backups use", async () => {
    await mustCli("share", "edit", "Mac", "--time-machine", "8");
    assert.deepEqual(await space("Mac"), { size: GB8, free: 0 });
  });

  it("leaves an ordinary share with the size of the disk", async () => {
    assert.equal((await space("Data")).size, await diskSize());
  });

  it("keeps its folder for itself", async () => {
    const config = async () => (await stack.samba("cat", "/data/config/config.json")).stdout;
    const unchanged = await config();
    for (const args of [
      ["Other", "--path", "Mac/inside"],
      ["Mac2", "--path", "Mac", "--time-machine", "100"],
    ]) {
      const result = await cli("", "share", "add", ...args);
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, /error: the folder must not .*'Mac'/);
    }
    assert.equal(await config(), unchanged);
  });

  it("refuses a bad limit and read-only", async () => {
    const config = async () => (await stack.samba("cat", "/data/config/config.json")).stdout;
    const unchanged = await config();
    for (const [args, reason] of [
      [["add", "Bad", "--time-machine", "1.5"], /the limit must be a whole number of GB.*or off/],
      [["add", "Bad", "--time-machine", "500", "--read-only"], /cannot be read-only/],
      [["edit", "Mac", "--read-only"], /cannot be read-only/],
    ] as const) {
      const result = await cli("", "share", ...args);
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, reason);
    }
    assert.equal(await config(), unchanged);
  });

  it("warns about a limit that is larger than the room on the disk", async () => {
    const big = await mustCli("share", "add", "Big", "--time-machine", "1000000");
    assert.match(big.stderr, /warning: the limit of 'Big' is 1000000 GB, but the disk only has/);
    // Not 500 GB: a machine that runs the tests may have less room.
    const small = await mustCli("share", "add", "Small", "--time-machine", "1");
    assert.doesNotMatch(small.stderr, /warning:/);
  });

  it("warns about other files in the folder of a new share", async () => {
    const made = await stack.client(
      "sh",
      "-ec",
      "mkdir /shares/used && touch /shares/used/a.txt && chown -R 1234:100 /shares/used",
    );
    assert.equal(made.code, 0, made.stderr);
    const added = await mustCli("share", "add", "Used", "--path", "used", "--time-machine", "1");
    assert.match(added.stderr, /warning: the folder of 'Used' already has other files/);
  });

  it("names a backup that Samba does not count on the page of the share", async () => {
    await backup("/shares/Mac/Mac.backupbundle", 1);
    const [, token = ""] = /setup token: ([0-9a-f]{32})/.exec(await stack.logs()) ?? [];
    const browser = new Browser(stack);
    await browser.get("/setup");
    const password = "admin first pw+1";
    const done = await browser.post("/setup", { token, password, repeat: password });
    assert.equal(done.status, 303, "setup");
    const page = await browser.get("/shares/Mac");
    assert.equal(page.status, 200);
    assert.match(
      page.body,
      /the limit does not work for the backup <span class="mono">Mac\.backupbundle<\/span>/,
    );
  });

  // Last, because it restarts the container.
  it("has the same limit after a restart", async () => {
    await stack.restart();
    const list = await mustCli("share", "list");
    assert.match(list.stdout, /Mac\s+shares\s+Mac\s+yes\s+no\s+8 GB\s+alice:rw/);
    assert.match(list.stdout, /Data\s+shares\s+Data\s+yes\s+no\s+-\s+alice:rw/);
    assert.equal((await space("Mac")).size, GB8);
  });
});

describe("Time Machine turned on and off", () => {
  const own = new Stack();

  const sambadrome = async (stdin: string, ...args: string[]) => {
    const result = await own.sambaInput(stdin, "sambadrome", ...args);
    assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
    return result;
  };
  const edit = (share: string, ...args: string[]) =>
    sambadrome("", "share", "edit", share, ...args);
  const config = async () => (await own.samba("cat", "/data/config/config.json")).stdout;

  /** The checksum of every file in the folder of "Files". */
  async function files(): Promise<string[]> {
    const found = await own.client("sh", "-ec", "find /shares/Files -type f -exec sha256sum {} +");
    assert.equal(found.code, 0, found.stderr);
    return found.stdout.trim().split("\n").sort();
  }

  /** What was there before is unchanged, and an ordinary client can save and read a file. */
  async function used(before: string[], name: string): Promise<string[]> {
    const saved = await own.smb("Files", login, `put /etc/hostname ${name}`);
    assert.equal(saved.code, 0, saved.stdout + saved.stderr);
    const read = await own.smb("Files", login, `get ${name} /tmp/${name}`);
    assert.equal(read.code, 0, read.stdout + read.stderr);
    assert.equal((await own.client("cmp", "/etc/hostname", `/tmp/${name}`)).code, 0, name);
    const now = await files();
    for (const line of before) assert.ok(now.includes(line), line);
    return now;
  }

  before(async () => {
    await own.up();
    await sambadrome("secret123\n", "user", "add", "alice");
    for (const args of [["Limited", "--time-machine", "500"], ["Files"], ["Endless"]]) {
      await sambadrome("", "share", "add", ...args);
      await sambadrome("", "access", "grant", args[0] ?? "", "alice", "rw");
    }
    await edit("Endless", "--time-machine", "no-limit");
  });
  after(() => own.destroy());

  it("has the size of the disk without a limit, and the limit with one", async () => {
    const smbConf = await own.samba("cat", "/etc/samba/smb.conf");
    const section = smbConf.stdout.slice(smbConf.stdout.indexOf("[Endless]"));
    assert.match(section, /^ {3}fruit:time machine = yes$/m);
    assert.doesNotMatch(section, /max size/);
    assert.equal((await space("Limited", own)).size, GB500);
    assert.equal((await space("Endless", own)).size, await diskSize(own));
  });

  it("leaves all files and backups in the folder, and only off disconnects", async () => {
    await backup("/shares/Files/Laptop.sparsebundle", 2, own);
    let kept = await used(await files(), "before.txt");
    const connected = await own.connect("Files", login);
    try {
      const on = await edit("Files", "--time-machine", "no-limit");
      assert.match(on.stderr, /note: .*'Files' can use it for Time Machine when they have/);
      assert.ok(await connected.canWrite("Files"), "kept when turned on");
      kept = await used(await files(), "on.txt");
      assert.equal((await space("Files", own)).size, await diskSize(own));

      await edit("Files", "--time-machine", "500");
      assert.ok(await connected.canWrite("Files"), "kept with a limit");
      kept = await used(kept, "limit.txt");
      assert.equal((await space("Files", own)).size, GB500);

      await edit("Files", "--time-machine", "no-limit");
      assert.ok(await connected.canWrite("Files"), "kept without the limit");
      kept = await used(kept, "no-limit.txt");
      assert.equal((await space("Files", own)).size, await diskSize(own));

      await edit("Files", "--time-machine", "off");
      assert.equal(await connected.canWrite("Files"), false, "closed when turned off");
      await used(kept, "off.txt");
      assert.equal((await space("Files", own)).size, await diskSize(own));
    } finally {
      connected.close();
    }
    assert.doesNotMatch(await config(), /"name": ?"Files"[^}]*timeMachine/);
  });

  it("is refused for a read-only share and an overlap, with nothing changed", async () => {
    await sambadrome("", "share", "add", "Archive", "--read-only");
    await sambadrome("", "share", "add", "Inside", "--path", "Files/inside");
    const unchanged = await config();
    for (const [share, reason] of [
      ["Archive", /'Archive' is read-only.*Make the share writable first/],
      ["Files", /also the folder of the share 'Inside' \(\/shares\/Files\/inside\)/],
      ["Inside", /also the folder of the share 'Files' \(\/shares\/Files\)/],
    ] as const) {
      const result = await own.sambaInput(
        "",
        "sambadrome",
        "share",
        "edit",
        share,
        "--time-machine",
        "no-limit",
      );
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stderr, reason);
    }
    assert.equal(await config(), unchanged);
  });
});
