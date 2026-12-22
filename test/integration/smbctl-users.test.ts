import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { Stack } from "./harness.ts";

const stack = new Stack();

const smbConf = (): string =>
  `${renderSmbConf(emptyConfig())}\n${["Data", "Other"]
    .map(
      (name) =>
        `[${name}]\n   path = /shares/${name.toLowerCase()}\n   valid users = alice tv\n   write list = alice tv\n`,
    )
    .join("\n")}`;

before(async () => {
  await stack.up();
  for (const folder of ["data", "other"]) {
    const made = await stack.samba(
      "install",
      "-d",
      "-o",
      "shareowner",
      "-g",
      "shareowner",
      `/shares/${folder}`,
    );
    assert.equal(made.code, 0, made.stderr);
  }
  const applied = await stack.smbctl(smbConf(), "apply");
  assert.equal(applied.code, 0, applied.stderr);
});
after(() => stack.destroy());

const add = (name: string, password: string) => stack.smbctl(`${password}\n`, "user-add", name);
const hasLinuxUser = async (name: string): Promise<boolean> =>
  (await stack.samba("id", name)).code === 0;
const hasSambaUser = async (name: string): Promise<boolean> =>
  (await stack.samba("pdbedit", "-L")).stdout.split("\n").some((l) => l.startsWith(`${name}:`));
const canLogin = async (name: string, password: string): Promise<boolean> =>
  (await stack.smb("Data", `${name}%${password}`, "ls")).code === 0;

describe("smbctl user-add", () => {
  it("creates a user that can log in and write", async () => {
    const result = await add("alice", "secret1");
    assert.equal(result.code, 0, result.stderr);
    const client = await stack.connect("Data", "alice%secret1");
    try {
      assert.equal(await client.canWrite("data"), true);
    } finally {
      client.close();
    }
  });

  it("accepts a password with spaces, quotes, % and non-ASCII letters", async () => {
    const password = `a b"c'd%e æøå`;
    const result = await add("tv", password);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await canLogin("tv", password), true);
  });

  it("sets only the password when the account already exists", async () => {
    const result = await add("alice", "secret2");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await canLogin("alice", "secret2"), true);
    assert.equal(await canLogin("alice", "secret1"), false);
  });

  for (const name of ["root", "webui", "shareowner", "ALICE", "-x", "a b", ""]) {
    it(`refuses the name ${JSON.stringify(name)}`, async () => {
      const result = await add(name, "secret1");
      assert.equal(result.code, 2, result.stderr);
    });
  }

  it("creates no account for a refused name", async () => {
    assert.equal(await hasLinuxUser("ALICE"), false);
    assert.equal(await hasSambaUser("ALICE"), false);
  });

  const badPasswords: [string, string][] = [
    ["an empty password", "\n"],
    ["no password at all", ""],
    ["a password with a tab", "ab\tc\n"],
    ["a password with a NUL byte", "ab\0cdefgh\n"],
    ["a password of 255 bytes", `${"x".repeat(255)}\n`],
  ];
  for (const [what, input] of badPasswords) {
    it(`refuses ${what}`, async () => {
      const result = await stack.smbctl(input, "user-add", "newuser");
      assert.equal(result.code, 2, result.stderr);
      assert.equal(await hasLinuxUser("newuser"), false);
    });
  }

  it("accepts a password of 254 bytes", async () => {
    const result = await stack.smbctl(`${"x".repeat(254)}\n`, "user-add", "longpw");
    assert.equal(result.code, 0, result.stderr);
    await stack.smbctl("", "user-del", "longpw");
  });
});

describe("smbctl refuses accounts it did not create", () => {
  const commands = ["user-passwd", "user-enable", "user-disable", "user-disconnect", "user-del"];
  for (const command of commands) {
    for (const name of ["root", "webui"]) {
      it(`${command} ${name}`, async () => {
        const result = await stack.smbctl("secret1\n", command, name);
        assert.equal(result.code, 2, result.stderr);
        assert.equal(await hasLinuxUser(name), true);
      });
    }
    if (command !== "user-del") {
      it(`${command} for a user that does not exist`, async () => {
        const result = await stack.smbctl("secret1\n", command, "nobody2");
        assert.equal(result.code, 2, result.stderr);
      });
    }
  }
});

describe("smbctl user-enable, user-disable and user-passwd", () => {
  it("disables and enables login", async () => {
    assert.equal((await stack.smbctl("", "user-disable", "alice")).code, 0);
    assert.equal(await canLogin("alice", "secret2"), false);
    assert.equal((await stack.smbctl("", "user-enable", "alice")).code, 0);
    assert.equal(await canLogin("alice", "secret2"), true);
  });

  it("enables the user again when the password is changed", async () => {
    assert.equal((await stack.smbctl("", "user-disable", "alice")).code, 0);
    const result = await stack.smbctl("secret3\n", "user-passwd", "alice");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await canLogin("alice", "secret3"), true);
  });

  it("handles a user without a Samba password", async () => {
    const removed = await stack.samba("smbpasswd", "-x", "alice");
    assert.equal(removed.code, 0, removed.stderr);
    assert.equal(await hasSambaUser("alice"), false);

    const disabled = await stack.smbctl("", "user-disable", "alice");
    assert.equal(disabled.code, 0, disabled.stderr);
    const enabled = await stack.smbctl("", "user-enable", "alice");
    assert.equal(enabled.code, 1, enabled.stderr);
    assert.match(enabled.stderr, /has no Samba password/);
    assert.equal(await hasSambaUser("alice"), false);

    const changed = await stack.smbctl("secret3\n", "user-passwd", "alice");
    assert.equal(changed.code, 0, changed.stderr);
    assert.equal(await canLogin("alice", "secret3"), true);
  });
});

describe("connections", () => {
  it("user-passwd keeps open connections, user-disconnect closes only that user's", async () => {
    const alice = await stack.connect("Data", "alice%secret3");
    const tv = await stack.connect("Other", `tv%a b"c'd%e æøå`);
    try {
      assert.equal(await alice.canWrite("data"), true);
      const changed = await stack.smbctl("secret4\n", "user-passwd", "alice");
      assert.equal(changed.code, 0, changed.stderr);
      assert.equal(await canLogin("alice", "secret3"), false);
      assert.equal(await canLogin("alice", "secret4"), true);
      assert.equal(await alice.canWrite("data"), true);

      const result = await stack.smbctl("", "user-disconnect", "alice");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await alice.canWrite("data"), false);
      assert.equal(await tv.canWrite("other"), true);
    } finally {
      alice.close();
      tv.close();
    }
  });

  it("user-disconnect without connections succeeds", async () => {
    const result = await stack.smbctl("", "user-disconnect", "alice");
    assert.equal(result.code, 0, result.stderr);
  });
});

describe("smbctl user-del", () => {
  it("deletes the password, the account and the connections", async () => {
    const alice = await stack.connect("Data", "alice%secret4");
    const tv = await stack.connect("Other", `tv%a b"c'd%e æøå`);
    try {
      assert.equal(await alice.canWrite("data"), true);
      const result = await stack.smbctl("", "user-del", "alice");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await alice.canWrite("data"), false);
      assert.equal(await hasLinuxUser("alice"), false);
      assert.equal(await hasSambaUser("alice"), false);
      const passwd = await stack.samba("cat", "/etc/passwd");
      assert.doesNotMatch(passwd.stdout, /^alice:/m);
      assert.equal(await tv.canWrite("other"), true);

      const again = await stack.smbctl("", "user-del", "alice");
      assert.equal(again.code, 0, again.stderr);
    } finally {
      alice.close();
      tv.close();
    }
  });

  it("deletes the password when the Linux user is already gone", async () => {
    assert.equal(await hasSambaUser("tv"), true);
    const removed = await stack.samba("deluser", "tv");
    assert.equal(removed.code, 0, removed.stderr);
    const result = await stack.smbctl("", "user-del", "tv");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(await hasSambaUser("tv"), false);
    assert.equal(await hasLinuxUser("tv"), false);
  });
});

// awk reads these names as numbers: "nan" and "inf" are then not equal to themselves, and "10" is
// equal to "010".
describe("smbctl with user names that look like numbers", () => {
  const names = ["Nan", "inf", "10", "010"];
  const login = async (name: string, password: string): Promise<boolean> =>
    (await stack.smb("Numbers", `${name}%${password}`, "ls")).code === 0;
  const run = async (command: string, name: string, stdin = ""): Promise<void> => {
    const result = await stack.smbctl(stdin, command, name);
    assert.equal(result.code, 0, `${command} ${name}: ${result.stderr}`);
  };

  before(async () => {
    const list = names.join(" ");
    const share = `[Numbers]\n   path = /shares/data\n   valid users = ${list}\n   write list = ${list}\n`;
    const applied = await stack.smbctl(`${renderSmbConf(emptyConfig())}\n${share}`, "apply");
    assert.equal(applied.code, 0, applied.stderr);
  });

  it("creates each of them and changes the password", async () => {
    for (const name of names) await run("user-add", name, "secret1\n");
    for (const name of names) {
      await run("user-passwd", name, `secret-${name}\n`);
      await run("user-disable", name);
      await run("user-enable", name);
      assert.equal(await login(name, `secret-${name}`), true, name);
    }
  });

  it("disconnects only the clients of the named user", async () => {
    const ten = await stack.connect("Numbers", "10%secret-10");
    const other = await stack.connect("Numbers", "010%secret-010");
    const nan = await stack.connect("Numbers", "Nan%secret-Nan");
    try {
      await run("user-disconnect", "10");
      assert.equal(await ten.canWrite("data"), false);
      assert.equal(await other.canWrite("data"), true);
      assert.equal(await nan.canWrite("data"), true);
      await run("user-disconnect", "Nan");
      assert.equal(await nan.canWrite("data"), false);
    } finally {
      ten.close();
      other.close();
      nan.close();
    }
  });

  it("keeps them through sync-users and deletes them", async () => {
    const state = names.map((name) => `${name} enabled\n`).join("");
    const synced = await stack.smbctl(state, "sync-users");
    assert.equal(synced.code, 0, synced.stderr);
    for (const name of names) {
      assert.equal(await login(name, `secret-${name}`), true, name);
      await run("user-del", name);
      assert.equal(await hasLinuxUser(name), false, name);
      assert.equal(await hasSambaUser(name), false, name);
    }
  });
});
