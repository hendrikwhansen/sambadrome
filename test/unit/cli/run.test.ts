import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { AuditLog } from "../../../src/audit/audit-log.ts";
import { AdminStore } from "../../../src/auth/admin-store.ts";
import { run } from "../../../src/cli/run.ts";
import { FileLock } from "../../../src/config/lock.ts";
import type { Config } from "../../../src/config/schema.ts";
import { ServiceError } from "../../../src/errors.ts";
import { context, type TestContext } from "../samba/context.ts";
import { EMPTY_STATUS, SAMPLE_STATUS } from "../samba/status-sample.ts";

function testAudit(dir: string): AuditLog {
  return new AuditLog({
    dir,
    lock: new FileLock(dir, 10_000, "audit"),
    maxBytes: 10 * 1024 * 1024,
  });
}

const alice = { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" };

const initial: Config = {
  version: 1,
  revision: 4,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "Files",
      browseable: true,
      readOnly: false,
      access: [{ user: "alice", level: "rw" }],
    },
  ],
  users: [alice],
};

interface Outcome {
  code: number;
  stdout: string[];
  stderr: string[];
  passwordReads: number;
  ctx: TestContext;
  audit: AuditLog;
}

async function cli(
  argv: string[],
  check: (outcome: Outcome) => Promise<void> | void,
  password: () => Promise<string> = async () => "secret123",
  start: Config = initial,
  prepare: (ctx: TestContext) => Promise<void> = async () => {},
): Promise<void> {
  const ctx = await context(start);
  try {
    ctx.output("share-mkdir", "created 1000:1000 775 ok\n");
    const audit = testAudit(ctx.dir);
    const outcome = { stdout: [], stderr: [], passwordReads: 0, ctx, audit } as unknown as Outcome;
    await prepare(ctx);
    outcome.code = await run(argv, {
      admin: new AdminStore(ctx.dir, ctx.lock),
      audit,
      service: ctx,
      readPassword: () => {
        outcome.passwordReads++;
        return password();
      },
      stdout: (text) => outcome.stdout.push(text),
      stderr: (text) => outcome.stderr.push(text),
    });
    await check(outcome);
  } finally {
    await ctx.cleanup();
  }
}

test("user list prints the table and returns 0", () =>
  cli(["user", "list"], ({ code, stdout, stderr }) => {
    assert.equal(code, 0);
    assert.equal(stdout.length, 1);
    assert.match(stdout[0] ?? "", /^NAME {3}STATE/);
    assert.deepEqual(stderr, []);
  }));

test("share list prints the table and returns 0", () =>
  cli(["share", "list"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout[0] ?? "", /Data {2}shares {3}data/);
  }));

test("user add reads the password and creates the user", () =>
  cli(["user", "add", "tv"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["User 'tv' was created."]);
    assert.ok((await ctx.store.load()).users.some((user) => user.name === "tv"));
    assert.equal(ctx.calls.find((call) => call.command === "user-add")?.stdin, "secret123\n");
  }));

test("a short password is a warning, not a failure", () =>
  cli(
    ["user", "add", "tv"],
    ({ code, stderr }) => {
      assert.equal(code, 0);
      assert.deepEqual(stderr, ["warning: the password has fewer than 8 characters"]);
    },
    async () => "short",
  ));

test("user passwd changes the password", () =>
  cli(["user", "passwd", "alice"], ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["The password of 'alice' was changed."]);
    const call = ctx.calls.find((c) => c.command === "user-passwd");
    assert.ok(call);
    assert.ok(call.args.includes("alice"));
    assert.equal(call.stdin, "secret123\n");
  }));

test("user disable and enable change the state", async () => {
  await cli(["user", "disable", "alice"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["User 'alice' is disabled."]);
    assert.equal((await ctx.store.load()).users[0]?.enabled, false);
  });
  await cli(
    ["user", "enable", "alice"],
    async ({ code, stdout, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual(stdout, ["User 'alice' is enabled."]);
      assert.equal((await ctx.store.load()).users[0]?.enabled, true);
    },
    undefined,
    { ...initial, users: [{ ...alice, enabled: false }] },
  );
});

test("user del removes the user and the access", () =>
  cli(["user", "del", "alice"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["User 'alice' was deleted."]);
    const config = await ctx.store.load();
    assert.deepEqual(config.users, []);
    assert.deepEqual(config.shares[0]?.access, []);
  }));

test("share add uses --path, --comment, --hidden and --read-only", () =>
  cli(
    [
      "share",
      "add",
      "Media",
      "--path",
      "tv/shows",
      "--comment",
      "Films",
      "--hidden",
      "--read-only",
    ],
    async ({ code, stdout, ctx }) => {
      assert.equal(code, 0);
      assert.equal(stdout.length, 1);
      const share = (await ctx.store.load()).shares.find((other) => other.name === "Media");
      assert.deepEqual(share, {
        name: "Media",
        path: "tv/shows",
        comment: "Films",
        browseable: false,
        readOnly: true,
        access: [],
      });
    },
  ));

test("share add defaults the folder to the name", () =>
  cli(["share", "add", "Photos"], async ({ code, ctx }) => {
    assert.equal(code, 0);
    const share = (await ctx.store.load()).shares.find((other) => other.name === "Photos");
    assert.equal(share?.path, "Photos");
    assert.equal(share?.browseable, true);
    assert.equal(share?.readOnly, false);
  }));

const macShare = {
  name: "Mac",
  path: "Mac",
  comment: "",
  browseable: true,
  readOnly: false,
  access: [],
  timeMachineGB: 500,
};

test("share add --time-machine creates a Time Machine share", () =>
  cli(["share", "add", "Mac", "--time-machine", "500"], async ({ code, stderr, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stderr, []);
    const share = (await ctx.store.load()).shares.find((other) => other.name === "Mac");
    assert.deepEqual(share, macShare);
  }));

test("share edit --time-machine changes the limit and prints the note", () =>
  cli(
    ["share", "edit", "Mac", "--time-machine", "600"],
    async ({ code, stdout, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual(stdout, ["Share 'Mac' was changed."]);
      assert.deepEqual(stderr, [
        "note: clients that are already connected to 'Mac' see the new size when they have reconnected",
      ]);
      assert.equal((await ctx.store.load()).shares[1]?.timeMachineGB, 600);
      assert.deepEqual(ctx.commands(), ["apply"]);
    },
    undefined,
    { ...initial, shares: [...initial.shares, macShare] },
  ));

test("share add --time-machine with --read-only fails and creates nothing", () =>
  cli(
    ["share", "add", "Mac", "--time-machine", "500", "--read-only"],
    async ({ code, stderr, ctx }) => {
      assert.equal(code, 1);
      assert.deepEqual(stderr, ["error: a Time Machine share cannot be read-only"]);
      assert.deepEqual(ctx.commands(), []);
      assert.deepEqual(await ctx.store.load(), initial);
    },
  ));

test("share add --time-machine takes no-limit and off", async () => {
  for (const [value, fields] of [
    ["no-limit", { timeMachine: true }],
    ["off", {}],
  ] as const) {
    await cli(["share", "add", "Mac", "--time-machine", value], async ({ code, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual(stderr, []);
      const share = (await ctx.store.load()).shares.find((other) => other.name === "Mac");
      const { timeMachineGB, ...plain } = macShare;
      assert.deepEqual(share, { ...plain, ...fields });
    });
  }
});

test("share edit --time-machine turns it on and off for an ordinary share", async () => {
  for (const [value, fields, notes] of [
    ["500", { timeMachineGB: 500 }, 1],
    ["no-limit", { timeMachine: true }, 1],
    ["off", {}, 0],
  ] as const) {
    await cli(["share", "edit", "Data", "--time-machine", value], async ({ code, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.equal(stderr.length, notes);
      if (notes > 0) assert.match(stderr[0] ?? "", /use it for Time Machine when they have/);
      const stored = (await ctx.store.load()).shares[0];
      assert.deepEqual(stored, { ...initial.shares[0], ...fields });
      // Off on a share where it is off disconnects nobody.
      assert.deepEqual(ctx.commands(), ["apply"]);
    });
  }
  const on = { ...initial, shares: [...initial.shares, macShare] };
  await cli(
    ["share", "edit", "Mac", "--time-machine", "off"],
    ({ code, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual(stderr, []);
      assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
    },
    undefined,
    on,
  );
});

test("share add and edit refuse other values of --time-machine, and name the three", async () => {
  for (const argv of [
    ["share", "add", "Mac"],
    ["share", "edit", "Data"],
  ]) {
    for (const value of ["on", "No-Limit", "1.5", "0", "1000001", ""]) {
      await cli([...argv, `--time-machine=${value}`], async ({ code, stderr, ctx }) => {
        assert.equal(code, 1);
        assert.deepEqual(stderr, [
          "error: the limit must be a whole number of GB from 1 to 1000000, or no-limit or off",
        ]);
        assert.deepEqual(ctx.commands(), []);
        assert.deepEqual(await ctx.store.load(), initial);
      });
    }
  }
});

test("the help of share add and edit says what --time-machine does", async () => {
  for (const [command, says] of [
    ["add", /every client sees a disk of that size.*backups can fill the disk/],
    ["edit", /keeps all files, but closes all connections.*interrupts a running backup/],
  ] as const) {
    await cli(["share", command, "--help"], ({ code, stdout }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\[--time-machine <GB>\|no-limit\|off\]/);
      assert.match(stdout[0] ?? "", says);
    });
  }
});

test("share add with a folder of another owner warns and returns 0", async () => {
  const ctx = await context(initial);
  try {
    ctx.output("share-mkdir", "exists 0:0 755 no-access\n");
    const stderr: string[] = [];
    const code = await run(["share", "add", "Old", "--path=-rf"], {
      admin: new AdminStore(ctx.dir, ctx.lock),
      audit: testAudit(ctx.dir),
      service: ctx,
      readPassword: async () => "",
      stdout: () => {},
      stderr: (text) => stderr.push(text),
    });
    assert.equal(code, 0);
    assert.match(stderr[0] ?? "", /^warning: .*sudo chown -R 1000:1000 '\.\/-rf'$/s);
  } finally {
    await ctx.cleanup();
  }
});

test("share edit changes the comment and the switches", () =>
  cli(
    ["share", "edit", "Data", "--comment", "New", "--hidden", "--read-only"],
    async ({ code, stdout, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual(stdout, ["Share 'Data' was changed."]);
      const share = (await ctx.store.load()).shares[0];
      assert.equal(share?.comment, "New");
      assert.equal(share?.browseable, false);
      assert.equal(share?.readOnly, true);
    },
  ));

test("share edit with --visible and --writable reverses the switches", async () => {
  const ctx = await context({
    ...initial,
    shares: [
      { ...(initial.shares[0] as Config["shares"][number]), browseable: false, readOnly: true },
    ],
  });
  try {
    const code = await run(["share", "edit", "Data", "--visible", "--writable"], {
      admin: new AdminStore(ctx.dir, ctx.lock),
      audit: testAudit(ctx.dir),
      service: ctx,
      readPassword: async () => "",
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(code, 0);
    const share = (await ctx.store.load()).shares[0];
    assert.equal(share?.browseable, true);
    assert.equal(share?.readOnly, false);
  } finally {
    await ctx.cleanup();
  }
});

test("share del removes the share", () =>
  cli(["share", "del", "Data"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["Share 'Data' was deleted. Its files are kept."]);
    assert.deepEqual((await ctx.store.load()).shares, []);
  }));

test("access grant from r to rw prints a note on stderr", () =>
  cli(
    ["access", "grant", "Data", "alice", "rw"],
    async ({ code, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.deepEqual((await ctx.store.load()).shares[0]?.access, [
        { user: "alice", level: "rw" },
      ]);
      assert.equal(stderr.length, 1);
      assert.match(stderr[0] ?? "", /^note: /);
    },
    undefined,
    {
      ...initial,
      shares: [
        {
          ...(initial.shares[0] as Config["shares"][number]),
          access: [{ user: "alice", level: "r" }],
        },
      ],
    },
  ));

test("access grant and revoke change the access", async () => {
  await cli(["access", "grant", "Data", "alice", "r"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["User 'alice' has 'r' access to 'Data'."]);
    assert.deepEqual((await ctx.store.load()).shares[0]?.access, [{ user: "alice", level: "r" }]);
  });
  await cli(["access", "revoke", "Data", "alice"], async ({ code, stdout, ctx }) => {
    assert.equal(code, 0);
    assert.deepEqual(stdout, ["User 'alice' has no access to 'Data'."]);
    assert.deepEqual((await ctx.store.load()).shares[0]?.access, []);
  });
});

test("a ServiceError gives error: on stderr and exit code 1", () =>
  cli(["user", "del", "nobody1"], ({ code, stdout, stderr }) => {
    assert.equal(code, 1);
    assert.deepEqual(stdout, []);
    assert.equal(stderr.length, 1);
    assert.match(stderr[0] ?? "", /^error: /);
  }));

test("an error from reading the password gives exit code 1", () =>
  cli(
    ["user", "add", "tv"],
    ({ code, stderr, ctx }) => {
      assert.equal(code, 1);
      assert.deepEqual(stderr, ["error: no password"]);
      assert.deepEqual(ctx.commands(), []);
    },
    async () => {
      throw new ServiceError("invalid", "no password");
    },
  ));

const usageErrors: [string, string[]][] = [
  ["no arguments", []],
  ["an unknown command", ["user", "frobnicate"]],
  ["an unknown group", ["frobnicate"]],
  ["a missing argument", ["user", "del"]],
  ["an extra argument", ["user", "del", "alice", "bob"]],
  ["an unknown option", ["user", "del", "alice", "--force"]],
  ["--path with share edit", ["share", "edit", "Data", "--path", "x"]],
  ["--hidden with --visible", ["share", "edit", "Data", "--hidden", "--visible"]],
  ["--read-only with --writable", ["share", "edit", "Data", "--read-only", "--writable"]],
  ["share edit without options", ["share", "edit", "Data"]],
  ["--time-machine with user add", ["user", "add", "tv", "--time-machine", "500"]],
  ["a password argument", ["user", "add", "tv", "secret123"]],
];

for (const [what, argv] of usageErrors) {
  test(`${what} gives exit code 2 and the usage`, () =>
    cli(argv, ({ code, stdout, stderr, passwordReads, ctx }) => {
      assert.equal(code, 2);
      assert.deepEqual(stdout, []);
      assert.match(stderr.join("\n"), /Usage:/);
      assert.equal(passwordReads, 0);
      assert.deepEqual(ctx.commands(), []);
    }));
}

test("--help gives the usage on stdout and 0", async () => {
  for (const argv of [["--help"], ["user", "--help"], ["share", "add", "--help"], ["help"]]) {
    await cli(argv, ({ code, stdout, stderr }) => {
      assert.equal(code, 0, argv.join(" "));
      assert.match(stdout.join("\n"), /Usage:/);
      assert.deepEqual(stderr, []);
    });
  }
});

test("the full help lists every command", () =>
  cli(["--help"], ({ stdout }) => {
    const text = stdout.join("\n");
    for (const name of [
      "user list",
      "user add",
      "user passwd",
      "user enable",
      "user disable",
      "user del",
      "share list",
      "share add",
      "share edit",
      "share del",
      "access grant",
      "access revoke",
      "storage list",
      "status",
    ]) {
      assert.ok(text.includes(`sambadrome ${name}`), name);
    }
  }));

const adminFile = (ctx: TestContext): string => join(ctx.dir, "admin.json");
const exists = (path: string): Promise<boolean> =>
  readFile(path).then(
    () => true,
    () => false,
  );
const withAdmin = async (ctx: TestContext): Promise<void> => {
  await new AdminStore(ctx.dir, ctx.lock).create("secret123");
};

test("reset-admin deletes the admin password and touches nothing else", async () => {
  let before = "";
  await cli(
    ["reset-admin"],
    async ({ code, stdout, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.equal(stdout.length, 1);
      assert.match(stdout[0] ?? "", /^The admin password was deleted\./);
      assert.deepEqual(stderr, []);
      assert.equal(await exists(adminFile(ctx)), false);
      assert.deepEqual(ctx.commands(), []);
      assert.equal(await readFile(join(ctx.dir, "config.json"), "utf8"), before);
    },
    undefined,
    initial,
    async (ctx) => {
      await withAdmin(ctx);
      before = await readFile(join(ctx.dir, "config.json"), "utf8");
    },
  );
});

test("reset-admin without an admin password changes nothing and returns 0", () =>
  cli(["reset-admin"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout[0] ?? "", /^There is no admin password\./);
  }));

test("reset-admin deletes a damaged admin.json", () =>
  cli(
    ["reset-admin"],
    async ({ code, ctx }) => {
      assert.equal(code, 0);
      assert.equal(await exists(adminFile(ctx)), false);
    },
    undefined,
    initial,
    (ctx) => writeFile(adminFile(ctx), "{"),
  ));

for (const argv of [
  ["reset-admin", "now"],
  ["reset-admin", "--path", "x"],
]) {
  test(`${argv.join(" ")} is wrong usage and deletes nothing`, () =>
    cli(
      argv,
      async ({ code, ctx }) => {
        assert.equal(code, 2);
        assert.equal(await exists(adminFile(ctx)), true);
      },
      undefined,
      initial,
      withAdmin,
    ));
}

test("reset-admin --help prints the usage, returns 0 and deletes nothing", () =>
  cli(
    ["reset-admin", "--help"],
    async ({ code, stdout, ctx }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /^Usage: sambadrome reset-admin\n/);
      assert.equal(await exists(adminFile(ctx)), true);
    },
    undefined,
    initial,
    withAdmin,
  ));

test("--help lists reset-admin", () =>
  cli(["--help"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout[0] ?? "", /sambadrome reset-admin\n/);
  }));

test("a known error is printed in plain words, with Samba's text as detail", () =>
  cli(
    ["share", "add", "Media"],
    ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.match(stderr[0] ?? "", /^error: Samba's configuration check \(testparm\) refused /);
      assert.ok(stderr.includes("detail: testparm rejected smb.conf: bad line"));
    },
    undefined,
    undefined,
    async (ctx) => ctx.fail("apply", 1, "testparm rejected smb.conf: bad line"),
  ));

test("an original of several lines gets one detail line each", () =>
  cli(
    ["share", "add", "Media"],
    ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.deepEqual(
        stderr.filter((line) => line.startsWith("detail:")),
        ["detail: testparm rejected smb.conf: bad line", "detail: line 2 of the output"],
      );
    },
    undefined,
    undefined,
    async (ctx) =>
      ctx.fail("apply", 1, "testparm rejected smb.conf: bad line\nline 2 of the output"),
  ));

test("an unknown error is printed as it is, without detail", () =>
  cli(
    ["share", "add", "Media"],
    ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.ok(stderr.includes("error: something unknown"));
      assert.ok(stderr.every((line) => !line.startsWith("detail:")));
    },
    undefined,
    undefined,
    async (ctx) => ctx.fail("apply", 1, "something unknown"),
  ));

async function withTimeZone(zone: string, action: () => Promise<void>): Promise<void> {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    await action();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

test("status prints the version, the connections and the open files", () =>
  withTimeZone("UTC", () =>
    cli(
      ["status"],
      ({ code, stdout, stderr }) => {
        assert.equal(code, 0);
        assert.deepEqual(stderr, []);
        const text = stdout.join("\n");
        assert.match(text, /^smbd is running \(Samba 4\.23\.14\)\./);
        assert.match(
          text,
          /alice {2}172\.19\.0\.3 {2}SMB3_11 {3}off {9}data {3}2026-12-20 23:26:12/,
        );
        assert.match(text, /Open files:\nSHARE {2}FILE {3}USER\nData {3}a\.txt {2}alice/);
      },
      undefined,
      undefined,
      async (ctx) => ctx.output("status", SAMPLE_STATUS),
    ),
  ));

test("status says none when nobody is connected", () =>
  cli(
    ["status"],
    ({ code, stdout }) => {
      assert.equal(code, 0);
      assert.match(stdout.join("\n"), /Connections: none\n\nOpen files: none$/);
    },
    undefined,
    undefined,
    async (ctx) => ctx.output("status", EMPTY_STATUS),
  ));

test("status fails with 1 when smbd is not running", () =>
  cli(
    ["status"],
    ({ code, stdout, stderr }) => {
      assert.equal(code, 1);
      assert.deepEqual(stdout, []);
      assert.match(stderr.join("\n"), /^error: smbd is not running\. /);
    },
    undefined,
    undefined,
    async (ctx) => ctx.fail("status", 4, "smbd is not running"),
  ));

test("status passes on a plain error when smbctl cannot be reached", () =>
  cli(
    ["status"],
    ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.match(
        stderr.join("\n"),
        /^error: the part of Sambadrome that runs as root \(smbctl\) did not answer\. /,
      );
      assert.doesNotMatch(stderr.join("\n"), /smbd is not running/);
    },
    undefined,
    undefined,
    async (ctx) =>
      ctx.fail(
        "status",
        1,
        "s6-ipcclient: fatal: unable to connect to /run/sambadrome-smbctl/socket: Connection refused",
      ),
  ));

test("status takes no arguments", () =>
  cli(["status", "now"], ({ code }) => {
    assert.equal(code, 2);
  }));

const COMMANDS: [string[], object][] = [
  [["user", "add", "bob"], { action: "user.add", target: "bob" }],
  [["user", "passwd", "alice"], { action: "user.passwd", target: "alice" }],
  [["user", "enable", "alice"], { action: "user.enable", target: "alice" }],
  [["user", "disable", "alice"], { action: "user.disable", target: "alice" }],
  [["user", "del", "alice"], { action: "user.del", target: "alice" }],
  [["share", "add", "Media"], { action: "share.add", target: "Media" }],
  [["share", "edit", "Data", "--comment", "x"], { action: "share.edit", target: "Data" }],
  [["share", "del", "Data"], { action: "share.del", target: "Data", files: "kept" }],
  [
    ["access", "grant", "Data", "alice", "r"],
    { action: "access.grant", target: "Data/alice", level: "r" },
  ],
  [["access", "revoke", "Data", "alice"], { action: "access.revoke", target: "Data/alice" }],
];

for (const [argv, expected] of COMMANDS) {
  test(`${argv.slice(0, 2).join(" ")} writes one audit entry`, () =>
    cli(argv, async ({ code, audit }) => {
      assert.equal(code, 0);
      const entries = await audit.read();
      assert.equal(entries.length, 1);
      assert.deepEqual(
        { ...entries[0], time: undefined },
        { time: undefined, actor: "cli", source: "cli", result: "ok", ...expected },
      );
    }));
}

test("a change that smbctl refuses writes one failed entry and returns 1", async () => {
  await cli(
    ["share", "add", "Media"],
    async ({ code, audit }) => {
      assert.equal(code, 1);
      const entries = await audit.read();
      assert.equal(entries.length, 1);
      assert.equal(entries[0]?.result, "failed");
      assert.equal(entries[0]?.original, "testparm rejected smb.conf: bad line");
    },
    undefined,
    initial,
    async (ctx) => ctx.fail("apply", 1, "testparm rejected smb.conf: bad line"),
  );
});

test("wrong usage, an invalid name and a missing user write no entry", async () => {
  for (const argv of [
    ["share", "edit", "Data"],
    ["user", "del"],
    ["user", "add", "-x"],
    ["user", "enable", "nobody"],
  ]) {
    await cli(argv, async ({ code, audit }) => {
      assert.notEqual(code, 0, argv.join(" "));
      assert.deepEqual(await audit.read(), [], argv.join(" "));
    });
  }
});

test("an audit log that cannot be written only warns", () =>
  cli(
    ["share", "add", "Media"],
    ({ code, stdout, stderr }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /^Share 'Media' was created. /);
      assert.match(stderr.join("\n"), /warning: the audit log could not be written: /);
    },
    undefined,
    initial,
    async (ctx) => {
      await mkdir(join(ctx.dir, "audit.log"));
    },
  ));

for (const withPassword of [true, false]) {
  test(`reset-admin writes one admin.reset entry ${withPassword ? "with" : "without"} a password`, () =>
    cli(
      ["reset-admin"],
      async ({ code, audit }) => {
        assert.equal(code, 0);
        const entries = await audit.read();
        assert.equal(entries.length, 1);
        assert.deepEqual(
          { ...entries[0], time: undefined },
          {
            time: undefined,
            actor: "cli",
            source: "cli",
            action: "admin.reset",
            target: "admin",
            result: "ok",
          },
        );
      },
      undefined,
      initial,
      async (ctx) => {
        if (withPassword) await withAdmin(ctx);
      },
    ));
}

test("reset-admin --help and wrong usage write no entry", async () => {
  for (const argv of [
    ["reset-admin", "--help"],
    ["reset-admin", "now"],
  ]) {
    await cli(
      argv,
      async ({ audit }) => assert.deepEqual(await audit.read(), [], argv.join(" ")),
      undefined,
      initial,
      withAdmin,
    );
  }
});

test("reset-admin with an audit log that cannot be written still deletes the password", () =>
  cli(
    ["reset-admin"],
    async ({ code, stderr, ctx }) => {
      assert.equal(code, 0);
      assert.equal(await exists(adminFile(ctx)), false);
      assert.match(stderr.join("\n"), /warning: the audit log could not be written: /);
    },
    undefined,
    initial,
    async (ctx) => {
      await withAdmin(ctx);
      await mkdir(join(ctx.dir, "audit.log"));
    },
  ));

test("reset-admin that cannot delete admin.json fails and writes one failed entry", () =>
  cli(
    ["reset-admin"],
    async ({ code, stderr, audit }) => {
      assert.equal(code, 1);
      assert.ok(stderr.join("\n").length > 0);
      const entries = await audit.read();
      assert.equal(entries.length, 1);
      assert.equal(entries[0]?.action, "admin.reset");
      assert.equal(entries[0]?.result, "failed");
      assert.ok((entries[0]?.error ?? "").length > 0);
    },
    undefined,
    initial,
    async (ctx) => {
      await mkdir(join(adminFile(ctx), "keep"), { recursive: true });
    },
  ));

const SET_ASIDE = ".sambadrome-deleting-abc123";

for (const [what, prepare, said, files] of [
  [
    "deletes the files",
    async (ctx: TestContext) => ctx.output("share-setaside", `${SET_ASIDE}\n`),
    "Share 'Data' was deleted, and so were its files.",
    "deleted",
  ],
  [
    "says that the files were kept",
    async (ctx: TestContext) => ctx.fail("share-setaside", 2, "no"),
    "Share 'Data' was deleted. Its files are kept.",
    "kept",
  ],
  [
    "says that not all files were deleted",
    async (ctx: TestContext) => {
      ctx.output("share-setaside", `${SET_ASIDE}\n`);
      ctx.fail("share-purge", 1, "no");
    },
    "Share 'Data' was deleted, but not all of its files.",
    "partly",
  ],
] as const) {
  test(`share del --delete-files ${what}`, () =>
    cli(
      ["share", "del", "Data", "--delete-files"],
      async ({ code, stdout, stderr, audit }) => {
        assert.equal(code, 0);
        assert.deepEqual(stdout, [said]);
        assert.equal(stderr.length, files === "deleted" ? 0 : 1);
        assert.deepEqual(
          (await audit.read()).map((entry) => entry.files),
          files === "kept" ? ["kept"] : [files, "deleting"],
        );
      },
      undefined,
      initial,
      prepare,
    ));
}

test("share del --delete-files is in the audit log while the files are still being deleted", () => {
  let during: unknown;
  return cli(
    ["share", "del", "Data", "--delete-files"],
    async () => {
      // What is there if the command is interrupted now.
      assert.deepEqual(during, [["share.del", "Data", "deleting", "ok"]]);
    },
    undefined,
    initial,
    async (ctx) => {
      ctx.output("share-setaside", `${SET_ASIDE}\n`);
      ctx.smbctl.sharePurge = async () => {
        during = (await testAudit(ctx.dir).read()).map((entry) => [
          entry.action,
          entry.target,
          entry.files,
          entry.result,
        ]);
      };
    },
  );
});

test("share del --delete-files of a shared folder changes nothing and returns 1", () =>
  cli(
    ["share", "del", "Data", "--delete-files"],
    async ({ code, stderr, ctx, audit }) => {
      assert.equal(code, 1);
      assert.match(stderr.join("\n"), /^error: the share 'Copy' uses \/shares\/data/);
      assert.deepEqual(ctx.calls, []);
      assert.deepEqual(await audit.read(), []);
    },
    undefined,
    {
      ...initial,
      shares: [
        ...initial.shares,
        { ...(initial.shares[0] as (typeof initial.shares)[0]), name: "Copy" },
      ],
    },
  ));

test("the help of share del says that deleting files cannot be undone", () =>
  cli(["share", "del", "--help"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout.join("\n"), /share del <name> \[--delete-files\][\s\S]*cannot be undone/);
  }));

/** Makes the context have these storages. */
const mounted =
  (...names: string[]) =>
  async (ctx: TestContext): Promise<void> => {
    ctx.storages = names.map((name) => ({ name, dir: join(ctx.dir, name) }));
    ctx.freeBytes = async () => 3.4e9;
  };

const SEVERAL = ["shares", "files", "media"];

/** Data is in "shares", and Films in "media". */
const twoStorages: Config = {
  ...initial,
  shares: [
    ...initial.shares,
    { ...(initial.shares[0] as Config["shares"][number]), name: "Films", storage: "media" },
  ],
};

test("share add without --storage uses the only storage, also when it is not shares", () =>
  cli(
    ["share", "add", "Films"],
    async ({ code, ctx }) => {
      assert.equal(code, 0);
      const share = (await ctx.store.load()).shares.find((other) => other.name === "Films");
      assert.equal(share?.storage, "media");
    },
    undefined,
    initial,
    mounted("media"),
  ));

test("share add without --storage fails with several storages and lists them", () =>
  cli(
    ["share", "add", "Films"],
    async ({ code, stderr, ctx }) => {
      assert.equal(code, 1);
      assert.match(stderr.join("\n"), /^error: there are several .*: shares, files, media$/);
      assert.deepEqual(ctx.commands(), []);
      assert.deepEqual(await ctx.store.load(), initial);
    },
    undefined,
    initial,
    mounted(...SEVERAL),
  ));

test("share add --storage stores the storage", () =>
  cli(
    ["share", "add", "Films", "--storage", "MEDIA"],
    async ({ code, ctx }) => {
      assert.equal(code, 0);
      const share = (await ctx.store.load()).shares.find((other) => other.name === "Films");
      assert.equal(share?.storage, "media");
    },
    undefined,
    initial,
    mounted(...SEVERAL),
  ));

test("share add without any storage fails and says that nothing is mounted", () =>
  cli(
    ["share", "add", "Films"],
    ({ code, stderr, ctx }) => {
      assert.equal(code, 1);
      assert.match(stderr.join("\n"), /^error: nothing is mounted at \/shares or below \/storage/);
      assert.deepEqual(ctx.commands(), []);
    },
    undefined,
    initial,
    mounted(),
  ));

test("the help of share add and of storage names the storages", async () => {
  await cli(["share", "add", "--help"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout.join("\n"), /\[--path <folder>\] \[--storage <name>\]/);
    assert.match(stdout.join("\n"), /--storage is required when there are several/);
  });
  await cli(["storage", "--help"], ({ code, stdout }) => {
    assert.equal(code, 0);
    assert.match(stdout.join("\n"), /^Usage:\n {2}sambadrome storage list\n/);
    assert.doesNotMatch(stdout.join("\n"), /share add/);
  });
});

test("storage list shows every storage, also one that is gone, and warns", () =>
  cli(
    ["storage", "list"],
    ({ code, stdout, stderr }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\nshares {2}\/shares {9}3\.4 GB {2}1 {7}available\n/);
      assert.match(stdout[0] ?? "", /\nmedia {3}\/storage\/media {2}- {7}1 {7}not mounted$/);
      assert.equal(stderr.length, 1);
      assert.match(stderr[0] ?? "", /^warning: the storage 'media' is gone/);
    },
    undefined,
    twoStorages,
    mounted("shares", "files"),
  ));

test("storage list with one storage and no shares has no warning", () =>
  cli(
    ["storage", "list"],
    ({ code, stdout, stderr }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\nshares {2}\/shares {2}3\.4 GB {2}0 {7}available$/);
      assert.deepEqual(stderr, []);
    },
    undefined,
    { ...initial, shares: [] },
    mounted("shares"),
  ));

test("storage list without any storage says so and returns 0", () =>
  cli(
    ["storage", "list"],
    ({ code, stderr }) => {
      assert.equal(code, 0);
      assert.match(stderr[0] ?? "", /^warning: nothing is mounted at \/shares or below \/storage/);
    },
    undefined,
    initial,
    mounted(),
  ));

test("share list shows the storage and whether it is mounted", () =>
  cli(
    ["share", "list"],
    ({ code, stdout }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\nData {3}shares {15}data /);
      assert.match(stdout[0] ?? "", /\nFilms {2}media \(not mounted\) {2}data /);
    },
    undefined,
    twoStorages,
    mounted("shares"),
  ));

test("status warns about a storage that is gone, and returns 0 when smbd runs", () =>
  cli(
    ["status"],
    ({ code, stderr }) => {
      assert.equal(code, 0);
      assert.equal(stderr.length, 1);
      assert.match(stderr[0] ?? "", /^warning: the storage 'media' is gone/);
    },
    undefined,
    twoStorages,
    async (ctx) => ctx.output("status", EMPTY_STATUS),
  ));

test("status warns about the storages also when smbd does not run", () =>
  cli(
    ["status"],
    ({ code, stderr }) => {
      assert.equal(code, 1);
      assert.match(stderr[0] ?? "", /^warning: nothing is mounted/);
      assert.match(stderr.join("\n"), /\nerror: smbd is not running/);
    },
    undefined,
    initial,
    async (ctx) => {
      ctx.storages = [];
      ctx.fail("status", 4, "smbd is not running");
    },
  ));

/** The folder of no share in "media" is there. */
const emptyMedia = async (ctx: TestContext): Promise<void> => {
  await mounted("shares", "media")(ctx);
  ctx.folderMissing = async (dir) => dir === join(ctx.dir, "media");
  ctx.output("status", EMPTY_STATUS);
};

const EMPTY_WARNING =
  /^warning: the disk of the storage 'media' \(\/storage\/media\) is probably not mounted .*: Films\. /;

test("storage list, share list and status show a disk that is probably not mounted", async () => {
  await cli(
    ["storage", "list"],
    ({ code, stdout, stderr }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\nmedia {3}\/storage\/media {2}- {7}1 {7}disk not mounted\?$/);
      assert.match(stderr[0] ?? "", EMPTY_WARNING);
    },
    undefined,
    twoStorages,
    emptyMedia,
  );
  await cli(
    ["share", "list"],
    ({ code, stdout }) => {
      assert.equal(code, 0);
      assert.match(stdout[0] ?? "", /\nFilms {2}media \(disk not mounted\?\) {2}data /);
    },
    undefined,
    twoStorages,
    emptyMedia,
  );
  await cli(
    ["status"],
    ({ code, stderr }) => {
      assert.equal(code, 0);
      assert.equal(stderr.length, 1);
      assert.match(stderr[0] ?? "", EMPTY_WARNING);
    },
    undefined,
    twoStorages,
    emptyMedia,
  );
});
