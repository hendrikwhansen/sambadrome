import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Config, emptyConfig } from "../../src/config/schema.ts";
import { DIFFICULT_VALUES } from "../difficult-values.ts";
import { Browser, Stack, startWithConfig } from "./harness.ts";

// The difficult values go through the web UI, the command line and config.json to the real Samba.
// The tests build on each other: every test starts from where the one before it ended.

const stack = new Stack();
const browser = new Browser(stack);
const admin = "admin first pw+1";

/** One share for every value that can be a folder or a comment. */
const SHARES = DIFFICULT_VALUES.filter((v) => v.folder || v.comment !== false).map((given, i) => ({
  given,
  name: `S${i}`,
  folder: given.folder ? given.value : `plain/${i}`,
  /** What is typed, and what is stored. */
  typed: given.comment === false ? "" : given.value,
  comment: given.comment === false ? "" : given.comment,
}));

const read = async (path: string): Promise<string> => {
  const result = await stack.samba("cat", path);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};

let global = "";

/** Samba has exactly these shares: in the file, line by line, and as it reads the file itself. */
async function assertSmbConf(shares = SHARES): Promise<void> {
  const sections = shares.map(({ name, folder, comment }) =>
    [
      `[${name}]`,
      `   path = /shares/${folder}`,
      ...(comment === "" ? [] : [`   comment = ${comment}`]),
      "   browseable = yes",
      "   read only = yes",
      "   valid users = shareowner",
      "",
    ].join("\n"),
  );
  assert.equal(await read("/etc/samba/smb.conf"), [global, ...sections].join("\n"));
  const report = await stack.samba("testparm", "-s");
  assert.equal(report.code, 0, report.stderr);
  const names = shares.map(({ name }) => `[${name}]`);
  assert.deepEqual(report.stdout.match(/^\[.*\]$/gm), ["[global]", ...names]);
  assert.equal((await stack.samba("test", "-e", "/tmp/injected")).code, 1);
}

/** The Linux accounts and the Samba accounts with their password hashes. */
const accounts = async (): Promise<string> => {
  const result = await stack.samba("sh", "-c", "cat /etc/passwd && pdbedit -L -w");
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};

const cli = (stdin: string, ...args: string[]) => stack.sambaInput(stdin, "sambadrome", ...args);

before(async () => {
  await stack.up();
  global = await read("/etc/samba/smb.conf"); // no shares yet
  assert.ok(!global.includes("path"));
  const [, token = ""] = /setup token: ([0-9a-f]{32})/.exec(await stack.logs()) ?? [];
  await browser.get("/setup");
  const done = await browser.post("/setup", { token, password: admin, repeat: admin });
  assert.equal(done.status, 303, "setup");
});
after(() => stack.destroy());

describe("difficult values in the container", () => {
  it("the web UI creates shares with exactly the expected lines", async () => {
    for (const { given, name, folder, typed } of SHARES) {
      await browser.get("/shares/_new");
      const page = await browser.post("/shares", { name, path: folder, comment: typed });
      assert.equal(page.status, 303, given.what);
    }
    await assertSmbConf();
  });

  it("the web UI refuses the others and changes nothing", async () => {
    const start = await accounts();
    await browser.get("/shares/_new");
    for (const given of DIFFICULT_VALUES) {
      const fields: [string, Record<string, string>][] = [];
      const password = { password: "secret-pw-1", repeat: "secret-pw-1" };
      if (!given.share) fields.push(["/shares", { name: given.value, path: "x" }]);
      if (!given.folder) fields.push(["/shares", { name: "New", path: given.value }]);
      if (given.comment === false) {
        fields.push(["/shares", { name: "New", path: "x", comment: given.value }]);
      }
      if (!given.user) fields.push(["/users", { name: given.value, ...password }]);
      for (const [url, values] of fields) {
        const page = await browser.post(url, values);
        assert.equal(page.status, 422, `${given.what} in ${JSON.stringify(Object.keys(values))}`);
      }
    }
    await assertSmbConf();
    assert.deepEqual(JSON.parse(await read("/data/config/config.json")).users, []);
    assert.equal(await accounts(), start);
  });

  it("config.json with the same values gives the same lines after a restart", async () => {
    await stack.restart();
    await assertSmbConf();
  });

  it("the command line does the same as the web UI", async () => {
    // One in three: the unit tests send every value through the command line.
    const third = <T>(list: readonly T[]) => list.filter((_, index) => index % 3 === 0);
    const moved = third(SHARES);
    for (const { given, name, folder, typed } of moved) {
      const removed = await cli("", "share", "del", name);
      assert.equal(removed.code, 0, removed.stderr);
      const options = [`--path=${folder}`, `--comment=${typed}`];
      const added = await cli("", "share", "add", name, ...options);
      assert.equal(added.code, 0, `${given.what}: ${added.stderr}`);
    }
    // A share that is created again comes last.
    const shares = [...SHARES.filter((share) => !moved.includes(share)), ...moved];
    await assertSmbConf(shares);
    const start = await accounts();
    // A program argument cannot hold a NUL byte.
    for (const given of third(DIFFICULT_VALUES.filter(({ value }) => !value.includes("\0")))) {
      const commands: string[][] = [];
      if (!given.share) commands.push(["share", "add", given.value, "--path=x"]);
      if (!given.folder) commands.push(["share", "add", "New", `--path=${given.value}`]);
      if (!given.user) commands.push(["user", "add", given.value]);
      for (const command of commands) {
        const result = await cli("secret-pw-1\n", ...command);
        assert.notEqual(result.code, 0, `${given.what}: ${command.join(" ")}`);
      }
    }
    await assertSmbConf(shares);
    assert.equal(await accounts(), start);
  });

  it("passwords reach Samba unchanged", async () => {
    for (const [stdin, ...command] of [
      ["first-pw-1\n", "user", "add", "alice"],
      ["", "share", "add", "Data"],
      ["", "access", "grant", "Data", "alice", "r"],
    ] as const) {
      const result = await cli(stdin, ...command);
      assert.equal(result.code, 0, result.stderr);
    }
    for (const [index, given] of DIFFICULT_VALUES.entries()) {
      if (!given.password) continue;
      if (index % 2 === 0) {
        await browser.get("/users/alice");
        const fields = { password: given.value, repeat: given.value };
        const page = await browser.post("/users/alice/password", fields);
        assert.equal(page.status, 303, given.what);
      } else {
        const result = await cli(`${given.value}\n`, "user", "passwd", "alice");
        assert.equal(result.code, 0, `${given.what}: ${result.stderr}`);
      }
      const login = await stack.smb("Data", `alice%${given.value}`, "ls");
      assert.equal(login.code, 0, `${given.what}: ${login.stdout}`);
    }
  });
});

describe("config.json with a value that is refused", () => {
  const share = { path: "a", comment: "", browseable: true, readOnly: false, access: [] };
  const cases: [string, (config: Config) => void][] = [
    [
      "an extra setting in a comment",
      (c) => c.shares.push({ ...share, name: "New", comment: "a\n   root preexec = id" }),
    ],
    ["a share name that ends the section", (c) => c.shares.push({ ...share, name: "a]\n[b" })],
    [
      "a folder above /shares",
      (c) => c.shares.push({ ...share, name: "New", path: "a/../../etc" }),
    ],
    [
      "a system account as user",
      (c) => c.users.push({ name: "root", enabled: true, createdAt: "2026-12-18T10:00:00Z" }),
    ],
  ];
  for (const [what, change] of cases) {
    it(`stops the container: ${what}`, async () => {
      const own = new Stack();
      try {
        const config = emptyConfig();
        change(config);
        const result = await startWithConfig(own, JSON.stringify(config));
        assert.equal(result.code, 1, result.stderr);
        assert.match(result.stderr, /\/data\/config\/config\.json/);
      } finally {
        await own.destroy();
      }
    });
  }
});
