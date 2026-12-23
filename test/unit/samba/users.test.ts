import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { detailOf, ServiceError } from "../../../src/errors.ts";
import { renderSmbConf } from "../../../src/samba/smb-conf.ts";
import { SmbctlError } from "../../../src/samba/smbctl.ts";
import { addUser, changePassword, deleteUser, setUserEnabled } from "../../../src/samba/users.ts";
import { content, context, type TestContext } from "./context.ts";

const PASSWORD = "s3cret-Passw0rd";

const alice = { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" };
const tv = { name: "tv", enabled: false, createdAt: "2026-12-18T11:00:00Z" };

const initial: Config = {
  version: 1,
  revision: 4,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [
        { user: "alice", level: "rw" },
        { user: "tv", level: "r" },
      ],
    },
    { name: "Open", path: "open", comment: "", browseable: true, readOnly: false, access: [] },
  ],
  users: [alice, tv],
};

async function withContext(
  config: Config,
  run: (ctx: TestContext) => Promise<void>,
): Promise<void> {
  const ctx = await context(config);
  try {
    await run(ctx);
    // Passwords never reach an argument or config.json.
    for (const call of ctx.calls) {
      assert.ok(!call.args.some((arg) => arg.includes(PASSWORD)));
      if (call.command !== "user-add" && call.command !== "user-passwd") {
        assert.ok(!call.stdin.includes(PASSWORD));
      }
    }
    assert.ok(!(await readFile(ctx.store.file, "utf8")).includes(PASSWORD));
  } finally {
    await ctx.cleanup();
  }
}

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ServiceError, String(error));
    assert.equal(error.code, code);
    assert.ok(!error.message.includes(PASSWORD));
    return error;
  }
  throw new assert.AssertionError({ message: "expected a rejection" });
}

test("addUser adds the user to Samba and config.json", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await addUser(ctx, { name: "bob", password: PASSWORD });
    assert.deepEqual(notices, []);
    assert.deepEqual(ctx.commands(), ["user-add"]);
    assert.deepEqual(ctx.calls[0]?.args, ["user-add", "bob"]);
    assert.equal(ctx.calls[0]?.stdin, `${PASSWORD}\n`);
    const config = await ctx.store.load();
    assert.deepEqual(
      config.users.map((user) => user.name),
      ["alice", "tv", "bob"],
    );
    assert.equal(config.users[2]?.enabled, true);
  });
});

test("addUser warns about a short password", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await addUser(ctx, { name: "bob", password: "short" });
    assert.deepEqual(notices, [{ level: "warning", code: "short-password" }]);
  });
});

test("addUser refuses bad, reserved and existing names without any call", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(addUser(ctx, { name: "bad name", password: PASSWORD }), "invalid");
    await rejectsWith(addUser(ctx, { name: "root", password: PASSWORD }), "invalid");
    await rejectsWith(addUser(ctx, { name: "ALICE", password: PASSWORD }), "conflict");
    await rejectsWith(addUser(ctx, { name: "bob", password: "" }), "invalid");
    assert.deepEqual(ctx.calls, []);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("addUser leaves config.json alone when user-add fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-add", 1);
    await assert.rejects(addUser(ctx, { name: "bob", password: PASSWORD }), /user-add failed/);
    assert.deepEqual(await ctx.store.load(), initial);
    assert.deepEqual(ctx.commands(), ["user-add"]);
  });
});

test("addUser deletes the Samba user when saving fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.store.save = async () => {
      throw new Error("disk full");
    };
    await assert.rejects(addUser(ctx, { name: "bob", password: PASSWORD }), /disk full/);
    assert.deepEqual(ctx.commands(), ["user-add", "user-del"]);
    assert.deepEqual(ctx.calls[1]?.args, ["user-del", "bob"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("changePassword sets the password and disconnects the user", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await changePassword(ctx, { name: "Alice", password: PASSWORD });
    assert.deepEqual(notices, []);
    assert.deepEqual(ctx.commands(), ["user-passwd", "user-disconnect"]);
    assert.deepEqual(ctx.calls[0]?.args, ["user-passwd", "alice"]);
    assert.equal(ctx.calls[0]?.stdin, `${PASSWORD}\n`);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("changePassword disables a disabled user again before the disconnect", async () => {
  await withContext(initial, async (ctx) => {
    await changePassword(ctx, { name: "tv", password: PASSWORD });
    assert.deepEqual(ctx.commands(), ["user-passwd", "user-disable", "user-disconnect"]);
  });
});

test("changePassword says so when the user cannot be disabled again", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disable", 1);
    const error = await rejectsWith(
      changePassword(ctx, { name: "tv", password: PASSWORD }),
      "failed",
    );
    assert.match(error.message, /password of 'tv' was changed/);
    assert.match(error.message, /Disable the user again/);
    assert.ok(!ctx.commands().includes("user-disconnect"));
  });
});

test("changePassword warns about a short password and a failed disconnect", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disconnect", 3);
    const notices = await changePassword(ctx, { name: "alice", password: "short" });
    assert.deepEqual(notices, [
      { level: "warning", code: "short-password" },
      { level: "warning", code: "disconnect-failed", target: "user", name: "alice" },
    ]);
  });
});

test("changePassword refuses an unknown user", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(changePassword(ctx, { name: "nobody", password: PASSWORD }), "not-found");
    assert.deepEqual(ctx.calls, []);
  });
});

test("setUserEnabled disables: user-disable, save, then disconnect", async () => {
  await withContext(initial, async (ctx) => {
    const order: string[] = [];
    const save = ctx.store.save.bind(ctx.store);
    ctx.store.save = async (config) => {
      order.push("save");
      await save(config);
    };
    const notices = await setUserEnabled(ctx, { name: "alice", enabled: false });
    assert.deepEqual(notices, []);
    assert.deepEqual(ctx.commands(), ["user-disable", "user-disconnect"]);
    assert.deepEqual(order, ["save"]);
    const config = await ctx.store.load();
    assert.equal(config.users.find((user) => user.name === "alice")?.enabled, false);
  });
});

test("setUserEnabled enables without a disconnect", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await setUserEnabled(ctx, { name: "tv", enabled: true }), []);
    assert.deepEqual(ctx.commands(), ["user-enable"]);
    const config = await ctx.store.load();
    assert.equal(config.users.find((user) => user.name === "tv")?.enabled, true);
  });
});

test("setUserEnabled calls smbctl again when nothing changes", async () => {
  await withContext(initial, async (ctx) => {
    await setUserEnabled(ctx, { name: "alice", enabled: false });
    await setUserEnabled(ctx, { name: "alice", enabled: false });
    assert.deepEqual(ctx.commands(), [
      "user-disable",
      "user-disconnect",
      "user-disable",
      "user-disconnect",
    ]);
  });
});

test("setUserEnabled calls the opposite command when saving fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.store.save = async () => {
      throw new Error("disk full");
    };
    await assert.rejects(setUserEnabled(ctx, { name: "alice", enabled: false }), /disk full/);
    assert.deepEqual(ctx.commands(), ["user-disable", "user-enable"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("setUserEnabled leaves config.json alone when Samba fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disable", 1);
    await assert.rejects(setUserEnabled(ctx, { name: "alice", enabled: false }));
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("setUserEnabled refuses an unknown user", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(setUserEnabled(ctx, { name: "nobody", enabled: true }), "not-found");
  });
});

test("deleteUser removes the user and the access entries, applying before user-del", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await deleteUser(ctx, { name: "TV" });
    assert.deepEqual(notices, []);
    assert.deepEqual(ctx.commands(), ["apply", "user-del"]);
    const config = await ctx.store.load();
    assert.deepEqual(config.users, [alice]);
    assert.deepEqual(config.shares[0]?.access, [{ user: "alice", level: "rw" }]);
    assert.equal(ctx.calls[0]?.stdin, renderSmbConf(config));
    assert.deepEqual(ctx.calls[1]?.args, ["user-del", "tv"]);
  });
});

test("deleteUser deletes a user without any access the same way", async () => {
  const config: Config = { version: 1, revision: 4, shares: [], users: [alice] };
  await withContext(config, async (ctx) => {
    await deleteUser(ctx, { name: "alice" });
    assert.deepEqual(ctx.commands(), ["apply", "user-del"]);
    assert.deepEqual((await ctx.store.load()).users, []);
  });
});

test("deleteUser changes nothing when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(deleteUser(ctx, { name: "tv" }));
    assert.deepEqual(content(await ctx.store.load()), content(initial));
    assert.ok(!ctx.commands().includes("user-del"));
  });
});

test("deleteUser restores the configuration when user-del fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-del", 1);
    const error = await rejectsWith(deleteUser(ctx, { name: "tv" }), "failed");
    assert.match(error.message, /Delete the user again/);
    assert.deepEqual(content(await ctx.store.load()), content(initial));
    assert.deepEqual(ctx.commands(), ["apply", "user-del", "apply"]);
    assert.equal(ctx.calls[2]?.stdin, renderSmbConf(initial));
  });
});

test("deleteUser gives advice that works when the undo fails too", async () => {
  await withContext(initial, async (ctx) => {
    // The first apply succeeds, and the one that restores the configuration fails.
    const userDel = ctx.smbctl.userDel.bind(ctx.smbctl);
    ctx.smbctl.userDel = (name) => {
      ctx.fail("apply", 1);
      return userDel(name);
    };
    ctx.fail("user-del", 1);
    const error = await rejectsWith(deleteUser(ctx, { name: "tv" }), "failed");
    assert.match(error.message, /user-del failed.*apply failed/);
    assert.match(error.message, /Restart the container/);
    assert.doesNotMatch(error.message, /Delete the user again/);
    // The user is not in config.json, so another delete would only give "not-found".
    assert.deepEqual((await ctx.store.load()).users, [alice]);
    await rejectsWith(deleteUser(ctx, { name: "tv" }), "not-found");
  });
});

test("deleteUser keeps both originals when the step and its undo both fail", async () => {
  await withContext(initial, async (ctx) => {
    const apply = ctx.smbctl.apply.bind(ctx.smbctl);
    let applies = 0;
    ctx.smbctl.apply = (conf) => {
      applies++;
      if (applies === 2) throw new SmbctlError("apply failed", 1, "UNDO ORIGINAL");
      return apply(conf);
    };
    ctx.smbctl.userDel = () => {
      throw new SmbctlError("user-del failed", 1, "STEP ORIGINAL");
    };
    const error = await rejectsWith(deleteUser(ctx, { name: "tv" }), "failed");
    assert.equal(detailOf(error), "STEP ORIGINAL\nUNDO ORIGINAL");
  });
});

test("exit code 3 gives a disconnect-failed notice and the change stays", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("user-del", 3);
    const notices = await deleteUser(ctx, { name: "tv" });
    assert.deepEqual(notices, [
      { level: "warning", code: "disconnect-failed", target: "user", name: "tv" },
    ]);
    assert.deepEqual((await ctx.store.load()).users, [alice]);
  });
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disconnect", 3);
    const notices = await setUserEnabled(ctx, { name: "alice", enabled: false });
    assert.deepEqual(notices, [
      { level: "warning", code: "disconnect-failed", target: "user", name: "alice" },
    ]);
    const config = await ctx.store.load();
    assert.equal(config.users.find((user) => user.name === "alice")?.enabled, false);
  });
});

test("deleteUser returns what apply warned about first, not what the undo did", async () => {
  await withContext(initial, async (ctx) => {
    ctx.warn("apply", "warning: something failed\n");
    ctx.fail("user-del", 3);
    assert.deepEqual(await deleteUser(ctx, { name: "tv" }), [
      { level: "warning", code: "apply-warning", text: "something failed" },
      { level: "warning", code: "disconnect-failed", target: "user", name: "tv" },
    ]);
    assert.deepEqual((await ctx.store.load()).users, [alice]);
  });
});
