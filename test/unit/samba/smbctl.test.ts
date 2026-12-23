import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "../../../src/config/schema.ts";
import { plainError } from "../../../src/samba/error-text.ts";
import { type RunCommand, Smbctl, SmbctlError } from "../../../src/samba/smbctl.ts";

interface Call {
  file: string;
  args: readonly string[];
  stdin: string;
}

function fake(stderr = ""): { run: RunCommand; calls: Call[] } {
  const calls: Call[] = [];
  const run: RunCommand = async (file, args, stdin) => {
    calls.push({ file, args, stdin });
    return { stdout: "", stderr };
  };
  return { run, calls };
}

test("apply runs smbctl through the s6 service with the text on stdin", async () => {
  const { run, calls } = fake();
  await new Smbctl(run).apply("[global]\n");
  assert.deepEqual(calls, [
    {
      file: "s6-sudo",
      args: ["-e", "/run/sambadrome-smbctl/socket", "apply"],
      stdin: "[global]\n",
    },
  ]);
});

test("apply returns only the lines of stderr that are warnings", async () => {
  const { run } = fake("warning: one\nnoise\n\nwarning: two\nsmbctl: warning: no\n");
  assert.deepEqual(await new Smbctl(run).apply(""), ["warning: one", "warning: two"]);
  assert.deepEqual(await new Smbctl(fake("noise\n").run).apply(""), []);
  assert.deepEqual(await new Smbctl(fake().run).apply(""), []);
});

test("syncUsers sends one line per user and returns the warnings", async () => {
  const { run, calls } = fake("warning: one\n\nwarning: two\n");
  const users = [
    { name: "alice", enabled: true },
    { name: "tv", enabled: false },
  ] as User[];
  const warnings = await new Smbctl(run).syncUsers(users);
  assert.equal(calls[0]?.stdin, "alice enabled\ntv disabled\n");
  assert.deepEqual(calls[0]?.args, ["-e", "/run/sambadrome-smbctl/socket", "sync-users"]);
  assert.deepEqual(warnings, ["warning: one", "warning: two"]);
});

test("an error from the runner is passed on", async () => {
  const run: RunCommand = async () => {
    throw new SmbctlError("refused", 2);
  };
  await assert.rejects(new Smbctl(run).apply(""), (error: unknown) => {
    assert.ok(error instanceof SmbctlError);
    assert.equal(error.exitCode, 2);
    return true;
  });
});

test("a known text is translated, and the original is kept", async () => {
  const run: RunCommand = async () => {
    throw new SmbctlError("testparm rejected smb.conf: x", 1);
  };
  await assert.rejects(new Smbctl(run).apply(""), (error: unknown) => {
    assert.ok(error instanceof SmbctlError);
    assert.equal(error.message, plainError("testparm rejected smb.conf: x"));
    assert.match(error.message, /^Samba's configuration check/);
    assert.equal(error.exitCode, 1);
    assert.equal(error.original, "testparm rejected smb.conf: x");
    return true;
  });
});

test("an unknown text is kept as it is", async () => {
  const run: RunCommand = async () => {
    throw new SmbctlError("something unknown", 1);
  };
  await assert.rejects(new Smbctl(run).apply(""), (error: unknown) => {
    assert.ok(error instanceof SmbctlError);
    assert.equal(error.message, "something unknown");
    assert.equal(error.original, undefined);
    return true;
  });
});

test("userDisconnect still returns false for exit code 3", async () => {
  const run: RunCommand = async () => {
    throw new SmbctlError("could not disconnect", 3);
  };
  assert.equal(await new Smbctl(run).userDisconnect("alice"), false);
});

const PREFIX = ["-e", "/run/sambadrome-smbctl/socket"];

test("the user commands call smbctl with the right arguments", async () => {
  const { run, calls } = fake();
  const smbctl = new Smbctl(run);
  await smbctl.userAdd("alice", "secret-pw");
  await smbctl.userPasswd("alice", "other-pw");
  await smbctl.userEnable("alice");
  await smbctl.userDisable("alice");
  assert.equal(await smbctl.userDisconnect("alice"), true);
  assert.equal(await smbctl.userDel("alice"), true);
  assert.deepEqual(
    calls.map((call) => [call.args, call.stdin]),
    [
      [[...PREFIX, "user-add", "alice"], "secret-pw\n"],
      [[...PREFIX, "user-passwd", "alice"], "other-pw\n"],
      [[...PREFIX, "user-enable", "alice"], ""],
      [[...PREFIX, "user-disable", "alice"], ""],
      [[...PREFIX, "user-disconnect", "alice"], ""],
      [[...PREFIX, "user-del", "alice"], ""],
    ],
  );
});

test("a password is on stdin and in no argument", async () => {
  const { run, calls } = fake();
  const smbctl = new Smbctl(run);
  await smbctl.userAdd("alice", "secret-pw");
  await smbctl.userPasswd("alice", "secret-pw");
  for (const call of calls) {
    assert.ok(!call.args.some((arg) => arg.includes("secret-pw")));
    assert.equal(call.stdin, "secret-pw\n");
  }
});

test("userDisconnect and userDel return false for exit code 3 and reject for 1", async () => {
  for (const [method, name] of [
    ["userDisconnect", "alice"],
    ["userDel", "alice"],
  ] as const) {
    for (const [code, expected] of [
      [3, false],
      [1, "reject"],
    ] as const) {
      const run: RunCommand = async () => {
        throw new SmbctlError("nope", code);
      };
      const smbctl = new Smbctl(run);
      if (expected === "reject") {
        await assert.rejects(smbctl[method](name), (error: unknown) => {
          assert.ok(error instanceof SmbctlError);
          assert.equal(error.exitCode, 1);
          return true;
        });
      } else {
        assert.equal(await smbctl[method](name), false);
      }
    }
  }
});

test("shareMkdir parses the answer of share-mkdir", async () => {
  for (const [stdout, expected] of [
    [
      "created 1000:1000 775 ok\n",
      { created: true, uid: 1000, gid: 1000, mode: "775", usable: true },
    ],
    ["exists 0:0 700 no-access\n", { created: false, uid: 0, gid: 0, mode: "700", usable: false }],
  ] as const) {
    const run: RunCommand = async () => ({ stdout, stderr: "" });
    assert.deepEqual(await new Smbctl(run).shareMkdir("shares", "data"), expected);
  }
});

test("shareMkdir rejects other output", async () => {
  for (const stdout of [
    "",
    "ok\n",
    "created 1000:1000 775\n",
    "made 1:1 755 ok\n",
    "exists a:b 755 ok\n",
  ]) {
    const run: RunCommand = async () => ({ stdout, stderr: "" });
    await assert.rejects(new Smbctl(run).shareMkdir("shares", "data"), SmbctlError);
  }
});

test("shareMkdir passes the folder as an argument", async () => {
  const calls: Call[] = [];
  const run: RunCommand = async (file, args, stdin) => {
    calls.push({ file, args, stdin });
    return { stdout: "created 1:1 755 ok\n", stderr: "" };
  };
  await new Smbctl(run).shareMkdir("shares", "data");
  assert.deepEqual(calls[0]?.args, [
    "-e",
    "/run/sambadrome-smbctl/socket",
    "share-mkdir",
    "shares",
    "data",
  ]);
});

test("shareDisconnect returns false for exit code 3 and rejects for 1", async () => {
  const failing =
    (code: number): RunCommand =>
    async () => {
      throw new SmbctlError("nope", code);
    };
  assert.equal(await new Smbctl(failing(3)).shareDisconnect("Data"), false);
  await assert.rejects(new Smbctl(failing(1)).shareDisconnect("Data"), SmbctlError);
  const { run, calls } = fake();
  assert.equal(await new Smbctl(run).shareDisconnect("Data"), true);
  assert.deepEqual(calls[0]?.args, [
    "-e",
    "/run/sambadrome-smbctl/socket",
    "share-disconnect",
    "Data",
  ]);
});

test("status calls smbctl status and returns stdout, or undefined for exit code 4", async () => {
  const calls: Call[] = [];
  const run: RunCommand = async (file, args, stdin) => {
    calls.push({ file, args, stdin });
    return { stdout: "{}", stderr: "" };
  };
  assert.equal(await new Smbctl(run).status(), "{}");
  assert.deepEqual(calls[0], {
    file: "s6-sudo",
    args: ["-e", "/run/sambadrome-smbctl/socket", "status"],
    stdin: "",
  });
  const failing =
    (code: number): RunCommand =>
    async () => {
      throw new SmbctlError("smbd is not running", code);
    };
  assert.equal(await new Smbctl(failing(4)).status(), undefined);
  await assert.rejects(new Smbctl(failing(1)).status(), SmbctlError);
});

test("shareSetAside returns the new path, or undefined when there is no folder", async () => {
  const answer = (stdout: string) => new Smbctl(async () => ({ stdout, stderr: "" }));
  const path = "a b/.sambadrome-deleting-Ab12Cd";
  assert.equal(await answer(`${path}\n`).shareSetAside("shares", "a b/c"), path);
  assert.equal(
    await answer(".sambadrome-deleting-Ab12Cd\n").shareSetAside("shares", "c"),
    ".sambadrome-deleting-Ab12Cd",
  );
  assert.equal(await answer("").shareSetAside("shares", "c"), undefined);
  for (const stdout of ["c\n", "x.sambadrome-deleting-Ab12Cd\n", ".sambadrome-deleting-\n"]) {
    await assert.rejects(answer(stdout).shareSetAside("shares", "c"), /unexpected answer/);
  }
});

test("shareSetAside and sharePurge run their subcommands", async () => {
  const { run, calls } = fake();
  await new Smbctl(run).shareSetAside("shares", "-a b");
  await new Smbctl(run).sharePurge("shares", ".sambadrome-deleting-Ab12Cd");
  assert.deepEqual(
    calls.map((call) => call.args.slice(2)),
    [
      ["share-setaside", "shares", "-a b"],
      ["share-purge", "shares", ".sambadrome-deleting-Ab12Cd"],
    ],
  );
});
