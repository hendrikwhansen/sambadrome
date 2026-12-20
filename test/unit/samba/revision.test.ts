import assert from "node:assert/strict";
import { test } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import type { Notice } from "../../../src/samba/notices.ts";
import {
  addShare,
  deleteShare,
  editShare,
  grantAccess,
  revokeAccess,
} from "../../../src/samba/shares.ts";
import { addUser, changePassword, deleteUser, setUserEnabled } from "../../../src/samba/users.ts";
import { content, context, type TestContext } from "./context.ts";

const createdAt = "2026-12-18T10:00:00Z";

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
      access: [{ user: "alice", level: "rw" }],
    },
  ],
  users: [
    { name: "alice", enabled: true, createdAt },
    { name: "tv", enabled: true, createdAt },
  ],
};

type Change = (ctx: TestContext, revision?: number) => Promise<Notice[]>;

/** Every service function, with a change that does something. */
const changes: Record<string, Change> = {
  addUser: (ctx, revision) => addUser(ctx, { name: "bob", password: "secret123", revision }),
  changePassword: (ctx, revision) =>
    changePassword(ctx, { name: "alice", password: "secret123", revision }),
  setUserEnabled: (ctx, revision) =>
    setUserEnabled(ctx, { name: "alice", enabled: false, revision }),
  deleteUser: (ctx, revision) => deleteUser(ctx, { name: "alice", revision }),
  addShare: (ctx, revision) => addShare(ctx, { name: "Photos", revision }),
  editShare: (ctx, revision) => editShare(ctx, { name: "Data", comment: "New", revision }),
  deleteShare: (ctx, revision) => deleteShare(ctx, { name: "Data", revision }),
  grantAccess: (ctx, revision) =>
    grantAccess(ctx, { share: "Data", user: "tv", level: "r", revision }),
  revokeAccess: (ctx, revision) => revokeAccess(ctx, { share: "Data", user: "alice", revision }),
};

async function withContext(run: (ctx: TestContext) => Promise<void>): Promise<void> {
  const ctx = await context(initial);
  try {
    ctx.output("share-mkdir", "created 1000:1000 775 ok\n");
    await run(ctx);
  } finally {
    await ctx.cleanup();
  }
}

for (const [name, change] of Object.entries(changes)) {
  // The SMB password is not in config.json.
  const after = name === "changePassword" ? 4 : 5;

  test(`${name} gives the configuration the next revision`, async () => {
    for (const revision of [4, undefined]) {
      await withContext(async (ctx) => {
        await change(ctx, revision);
        assert.equal((await ctx.store.load()).revision, after);
      });
    }
  });

  test(`${name} refuses another revision without doing anything`, async () => {
    for (const revision of [3, 5, Number.NaN]) {
      await withContext(async (ctx) => {
        await assert.rejects(change(ctx, revision), { name: "ServiceError", code: "stale" });
        assert.deepEqual(ctx.calls, []);
        assert.deepEqual(await ctx.store.load(), initial);
      });
    }
  });
}

test("a change that changes nothing keeps the revision", async () => {
  await withContext(async (ctx) => {
    await editShare(ctx, { name: "Data", readOnly: false });
    await grantAccess(ctx, { share: "Data", user: "alice", level: "rw" });
    await revokeAccess(ctx, { share: "Data", user: "tv" });
    await setUserEnabled(ctx, { name: "alice", enabled: true });
    assert.equal((await ctx.store.load()).revision, 4);
  });
});

test("a change that is undone uses up its revision", async () => {
  await withContext(async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(editShare(ctx, { name: "Data", comment: "New" }));
    const undone = await ctx.store.load();
    assert.deepEqual(content(undone), content(initial));
    assert.equal(undone.revision, 6);
  });
});

test("a user that could not be deleted is restored with a new revision", async () => {
  await withContext(async (ctx) => {
    ctx.fail("user-del", 1);
    await assert.rejects(deleteUser(ctx, { name: "tv" }));
    const restored = await ctx.store.load();
    assert.deepEqual(content(restored), content(initial));
    assert.equal(restored.revision, 6);
  });
});

test("of two changes from the same revision, only the first is made", async () => {
  await withContext(async (ctx) => {
    const results = await Promise.allSettled([
      editShare(ctx, { name: "Data", comment: "One", revision: 4 }),
      editShare(ctx, { name: "Data", comment: "Two", revision: 4 }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await ctx.store.load()).revision, 5);
  });
});
