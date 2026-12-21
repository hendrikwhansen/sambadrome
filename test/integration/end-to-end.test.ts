import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Result, Stack } from "./harness.ts";

// These tests use only the sambadrome command and an SMB client, like an administrator and the
// clients do.

const stack = new Stack();

const passwords = { alice: "alice-first-pw1", tv: "tv-first-pw-1" };
/** Every password used in this file, to check that none of them was written down. */
const used = new Set(Object.values(passwords));

before(async () => {
  await stack.up();
  await cli(passwords.alice, "user", "add", "alice");
  await cli(passwords.tv, "user", "add", "tv");
  await cli("", "share", "add", "Data", "--path", "data", "--comment", "Shared files");
  await cli("", "share", "add", "Other", "--path", "other");
});
after(() => stack.destroy());

/** Runs sambadrome and fails the test with its stderr if the exit code is not 0. */
async function cli(stdin: string, ...args: string[]): Promise<Result> {
  const result = await stack.sambaInput(stdin ? `${stdin}\n` : "", "sambadrome", ...args);
  assert.equal(result.code, 0, `sambadrome ${args.join(" ")}: ${result.stderr}`);
  return result;
}

/** Runs sambadrome without a password and with a failing exit code allowed. */
const tryCli = (stdin: string, ...args: string[]) =>
  stack.sambaInput(stdin ? `${stdin}\n` : "", "sambadrome", ...args);

const login = (user: keyof typeof passwords) => `${user}%${passwords[user]}`;
const connect = (share: string, user: keyof typeof passwords) => stack.connect(share, login(user));

/** Brings back the state that most tests start from: both users enabled, with rw on Data. */
async function reset(): Promise<void> {
  await tryCli(passwords.alice, "user", "add", "alice");
  await tryCli(passwords.tv, "user", "add", "tv");
  await tryCli("", "share", "add", "Data", "--path", "data");
  await cli(passwords.alice, "user", "passwd", "alice");
  await cli(passwords.tv, "user", "passwd", "tv");
  await cli("", "user", "enable", "alice");
  await cli("", "user", "enable", "tv");
  await cli("", "share", "edit", "Data", "--writable");
  await cli("", "access", "grant", "Data", "alice", "rw");
  await cli("", "access", "grant", "Data", "tv", "rw");
}

async function seedFile(): Promise<void> {
  const put = await stack.smb("Data", login("alice"), "put /etc/hostname seed.txt");
  assert.equal(put.code, 0, put.stderr);
}

async function canLogin(share: string, user: keyof typeof passwords): Promise<boolean> {
  return (await stack.smb(share, login(user), "ls")).code === 0;
}

async function exists(path: string): Promise<boolean> {
  return (await stack.client("test", "-e", path)).code === 0;
}

describe("access", () => {
  it("lets a user with rw put, list and delete", async () => {
    await reset();
    const put = await stack.smb("Data", login("alice"), "put /etc/hostname a.txt");
    assert.equal(put.code, 0, put.stderr);
    const ls = await stack.smb("Data", login("alice"), "ls");
    assert.match(ls.stdout, /a\.txt/);
    const del = await stack.smb("Data", login("alice"), "del a.txt");
    assert.equal(del.code, 0, del.stderr);
    assert.equal(await exists("/shares/data/a.txt"), false);
  });

  it("lets a user with r list and read, but not write or delete", async () => {
    await reset();
    await seedFile();
    await cli("", "access", "grant", "Data", "tv", "r");
    const ls = await stack.smb("Data", login("tv"), "ls");
    assert.match(ls.stdout, /seed\.txt/);
    const get = await stack.smb("Data", login("tv"), "get seed.txt /tmp/seed-copy");
    assert.equal(get.code, 0, get.stderr);
    assert.equal((await stack.client("test", "-s", "/tmp/seed-copy")).code, 0);

    await stack.smb("Data", login("tv"), "put /etc/hostname tv.txt");
    assert.equal(await exists("/shares/data/tv.txt"), false);
    await stack.smb("Data", login("tv"), "del seed.txt");
    assert.equal(await exists("/shares/data/seed.txt"), true);
  });

  it("keeps a user out of a share that only another user has access to", async () => {
    await reset();
    await cli("", "access", "grant", "Other", "alice", "rw");
    assert.equal(await canLogin("Other", "alice"), true);
    assert.equal(await canLogin("Other", "tv"), false);
  });

  it("lets nobody into a share that nobody has access to", async () => {
    await reset();
    await cli("", "access", "revoke", "Other", "alice");
    assert.equal(await canLogin("Other", "alice"), false);
    assert.equal(await canLogin("Other", "tv"), false);
  });
});

describe("ownership", () => {
  it("makes files and folders owned by PUID:PGID", async () => {
    await reset();
    const made = await stack.smb(
      "Data",
      login("alice"),
      "put /etc/hostname owned.txt; mkdir owned-dir",
    );
    assert.equal(made.code, 0, made.stderr);
    for (const path of ["owned.txt", "owned-dir"]) {
      const owner = await stack.client("stat", "-c", "%u:%g", `/shares/data/${path}`);
      assert.equal(owner.stdout.trim(), "1234:100", path);
    }
  });
});

describe("reduced access (D1)", () => {
  /** Connects both users to Data, makes the change, and checks that only tv is cut off. */
  async function cutsOffTv(...change: string[]) {
    await reset();
    await seedFile();
    const alice = await connect("Data", "alice");
    const tv = await connect("Data", "tv");
    try {
      assert.equal(await alice.canWrite("data"), true, "alice before");
      assert.equal(await tv.canWrite("data"), true, "tv before");
      await cli("", ...change);
      assert.equal(await tv.canWrite("data"), false, "tv after");
      assert.equal(await alice.canWrite("data"), true, "alice after");
    } finally {
      alice.close();
      tv.close();
    }
  }

  it("cuts off a user whose access is revoked", () => cutsOffTv("access", "revoke", "Data", "tv"));

  it("cuts off a user whose access goes from rw to r", () =>
    cutsOffTv("access", "grant", "Data", "tv", "r"));

  it("cuts off a disabled user", () => cutsOffTv("user", "disable", "tv"));

  it("cuts off a deleted user", () => cutsOffTv("user", "del", "tv"));

  it("cuts off every client of a share that becomes read-only", async () => {
    await reset();
    await cli("", "access", "grant", "Other", "alice", "rw");
    const alice = await connect("Data", "alice");
    const tv = await connect("Data", "tv");
    const aliceOther = await connect("Other", "alice");
    try {
      await cli("", "share", "edit", "Data", "--read-only");
      assert.equal(await alice.canWrite("data"), false, "alice on Data");
      assert.equal(await tv.canWrite("data"), false, "tv on Data");
      assert.equal(await aliceOther.canWrite("other"), true, "alice on Other");
    } finally {
      alice.close();
      tv.close();
      aliceOther.close();
    }
  });

  it("keeps the files of a deleted share", async () => {
    await reset();
    await seedFile();
    const alice = await connect("Data", "alice");
    try {
      await cli("", "share", "del", "Data");
      assert.equal(await alice.canWrite("data"), false);
    } finally {
      alice.close();
    }
    assert.equal(await exists("/shares/data/seed.txt"), true);
    assert.equal(await canLogin("Data", "alice"), false);
  });
});

describe("more access (D8)", () => {
  it("disconnects nobody, prints a note, and applies to new connections", async () => {
    await reset();
    await seedFile();
    await cli("", "access", "grant", "Data", "tv", "r");
    const tv = await connect("Data", "tv");
    try {
      const grant = await cli("", "access", "grant", "Data", "tv", "rw");
      assert.match(grant.stderr, /^note: /m);
      assert.equal(await tv.canRead("seed.txt"), true, "still connected");
      assert.equal(await tv.canWrite("data"), false, "keeps the old access");
    } finally {
      tv.close();
    }
    const put = await stack.smb("Data", login("tv"), "put /etc/hostname new.txt");
    assert.equal(put.code, 0, put.stderr);
    assert.equal(await exists("/shares/data/new.txt"), true);
  });
});

describe("a share that is no longer read-only (D8)", () => {
  it("disconnects nobody, prints a note, and applies to new connections", async () => {
    await reset();
    await seedFile();
    await cli("", "share", "edit", "Data", "--read-only");
    const alice = await connect("Data", "alice");
    try {
      const edit = await cli("", "share", "edit", "Data", "--writable");
      assert.match(edit.stderr, /^note: /m);
      assert.equal(await alice.canRead("seed.txt"), true, "still connected");
      assert.equal(await alice.canWrite("data"), false, "keeps the old access");
    } finally {
      alice.close();
    }
    const again = await connect("Data", "alice");
    try {
      assert.equal(await again.canWrite("data"), true, "a new connection");
    } finally {
      again.close();
    }
  });
});

describe("a new comment or visibility", () => {
  it("applies at once and disconnects nobody", async () => {
    const list = async (): Promise<string> => {
      const result = await stack.client("smbclient", "-L", "//samba", "-U", login("alice"));
      assert.equal(result.code, 0, result.stderr);
      return result.stdout;
    };
    await reset();
    const alice = await connect("Data", "alice");
    try {
      await cli("", "share", "edit", "Data", "--comment", "Comment two");
      assert.match(await list(), /\bData\b.*Comment two/);
      await cli("", "share", "edit", "Data", "--hidden");
      assert.doesNotMatch(await list(), /\bData\b/);
      assert.equal(await alice.canWrite("data"), true, "still connected");
    } finally {
      alice.close();
      await cli("", "share", "edit", "Data", "--visible");
    }
    assert.match(await list(), /\bData\b/);
  });
});

describe("new password (D9)", () => {
  it("closes the user's connection and leaves other users connected", async () => {
    await reset();
    const alice = await connect("Data", "alice");
    const tv = await connect("Data", "tv");
    try {
      const old = passwords.alice;
      passwords.alice = "alice-second-pw2";
      used.add(passwords.alice);
      await cli(passwords.alice, "user", "passwd", "alice");
      assert.equal(await alice.canWrite("data"), false, "alice is cut off");
      assert.equal(await tv.canWrite("data"), true, "tv stays connected");
      const refused = await stack.smb("Data", `alice%${old}`, "ls");
      assert.notEqual(refused.code, 0, "the old password works");
      assert.equal(await canLogin("Data", "alice"), true, "the new password");
    } finally {
      alice.close();
      tv.close();
    }
  });
});

describe("a disabled user", () => {
  it("cannot log in, also after a new password, until enabled", async () => {
    await reset();
    assert.equal(await canLogin("Data", "tv"), true);
    await cli("", "user", "disable", "tv");
    assert.equal(await canLogin("Data", "tv"), false, "disabled");
    passwords.tv = "tv-second-pw-2";
    used.add(passwords.tv);
    await cli(passwords.tv, "user", "passwd", "tv");
    assert.equal(await canLogin("Data", "tv"), false, "disabled, with a new password");
    await cli("", "user", "enable", "tv");
    assert.equal(await canLogin("Data", "tv"), true, "enabled");
  });
});

describe("changes without a restart", () => {
  it("keep smbd and open connections", async () => {
    await reset();
    const pid = async () => (await stack.samba("cat", "/run/samba/smbd.pid")).stdout.trim();
    const before = await pid();
    assert.match(before, /^\d+$/);
    const alice = await connect("Data", "alice");
    try {
      const carol = "carol-first-pw-3";
      used.add(carol);
      await cli("", "share", "add", "Extra");
      await cli(carol, "user", "add", "carol");
      await cli("", "access", "grant", "Extra", "carol", "rw");
      await cli("", "access", "grant", "Data", "carol", "r");
      assert.equal(await pid(), before, "smbd was restarted");
      assert.equal(await alice.canWrite("data"), true, "alice was disconnected");
      const put = await stack.smb("Extra", `carol%${carol}`, "put /etc/hostname c.txt");
      assert.equal(put.code, 0, put.stderr);
    } finally {
      alice.close();
    }
  });
});

describe("passwords", () => {
  it("are in neither the log nor config.json", async () => {
    const logs = await stack.logs();
    const config = (await stack.samba("cat", "/data/config/config.json")).stdout;
    assert.ok(config.includes('"alice"'), "config.json looks empty");
    for (const password of used) {
      assert.ok(!logs.includes(password), `${password} is in the log`);
      assert.ok(!config.includes(password), `${password} is in config.json`);
    }
  });
});
