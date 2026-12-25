import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { ServiceError } from "../../../src/errors.ts";
import {
  addShare,
  deleteShare,
  editShare,
  grantAccess,
  revokeAccess,
} from "../../../src/samba/shares.ts";
import { renderSmbConf } from "../../../src/samba/smb-conf.ts";
import { SmbctlError } from "../../../src/samba/smbctl.ts";
import { content, context, type TestContext } from "./context.ts";

const alice = { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" };
const tv = { name: "tv", enabled: true, createdAt: "2026-12-18T11:00:00Z" };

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
      access: [
        { user: "alice", level: "rw" },
        { user: "tv", level: "r" },
      ],
    },
    {
      name: "Media",
      path: "media",
      comment: "",
      browseable: true,
      readOnly: true,
      access: [{ user: "alice", level: "rw" }],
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
    ctx.output("share-mkdir", "created 1000:1000 775 ok\n");
    await run(ctx);
  } finally {
    await ctx.cleanup();
  }
}

async function rejectsWith(
  promise: Promise<unknown>,
  code: string,
  field?: string,
): Promise<ServiceError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ServiceError, String(error));
    assert.equal(error.code, code);
    if (field !== undefined) assert.equal(error.field, field);
    return error;
  }
  throw new assert.AssertionError({ message: "expected a rejection" });
}

const share = (config: Config, name: string) => config.shares.find((s) => s.name === name);

test("addShare with only a name uses defaults and creates the folder before apply", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await addShare(ctx, { name: "Photos" });
    assert.deepEqual(notices, []);
    assert.deepEqual(ctx.commands(), ["share-mkdir", "apply"]);
    assert.deepEqual(ctx.calls[0]?.args, ["share-mkdir", "shares", "Photos"]);
    const config = await ctx.store.load();
    assert.deepEqual(share(config, "Photos"), {
      name: "Photos",
      path: "Photos",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [],
    });
  });
});

test("addShare stores the given values", async () => {
  await withContext(initial, async (ctx) => {
    await addShare(ctx, {
      name: "Docs",
      path: "files/docs",
      comment: "Papers",
      browseable: false,
      readOnly: true,
    });
    const config = await ctx.store.load();
    assert.deepEqual(share(config, "Docs"), {
      name: "Docs",
      path: "files/docs",
      comment: "Papers",
      browseable: false,
      readOnly: true,
      access: [],
    });
  });
});

test("addShare refuses a bad name, folder or comment without any call", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(addShare(ctx, { name: "bad name" }), "invalid", "name");
    await rejectsWith(addShare(ctx, { name: "" }), "invalid", "name");
    await rejectsWith(addShare(ctx, { name: "Ok", path: "../etc" }), "invalid", "path");
    await rejectsWith(addShare(ctx, { name: "Ok", path: "/abs" }), "invalid", "path");
    await rejectsWith(addShare(ctx, { name: "Ok", comment: "a\nb" }), "invalid", "comment");
    assert.deepEqual(ctx.calls, []);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("addShare refuses an existing name in another case", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(addShare(ctx, { name: "data" }), "conflict", "name");
    assert.deepEqual(ctx.calls, []);
  });
});

test("addShare leaves config.json unchanged when share-mkdir fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-mkdir", 2);
    await assert.rejects(addShare(ctx, { name: "Photos" }), SmbctlError);
    assert.deepEqual(ctx.commands(), ["share-mkdir"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("addShare restores config.json when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(addShare(ctx, { name: "Photos" }));
    assert.deepEqual(content(await ctx.store.load()), content(initial));
  });
});

test("addShare warns when the folder is not owned or not usable", async () => {
  const cases: [string, boolean][] = [
    ["created 1000:1000 775 ok\n", false],
    ["exists 0:1000 775 ok\n", true],
    ["exists 1000:0 775 ok\n", true],
    ["exists 1000:1000 700 no-access\n", true],
  ];
  for (const [answer, warns] of cases) {
    await withContext(initial, async (ctx) => {
      ctx.output("share-mkdir", answer);
      const notices = await addShare(ctx, { name: "Photos" });
      if (!warns) {
        assert.deepEqual(notices, []);
        return;
      }
      assert.equal(notices.length, 1);
      const notice = notices[0];
      assert.ok(notice?.level === "warning" && notice.code === "folder-not-owned");
      assert.equal(notice.path, "Photos");
      assert.deepEqual(notice.owner, { uid: 1000, gid: 1000 });
      assert.equal(notice.folder.created, false);
      // The share is created anyway.
      assert.ok(share(await ctx.store.load(), "Photos"));
    });
  }
});

test("editShare changes each field alone", async () => {
  await withContext(initial, async (ctx) => {
    await editShare(ctx, { name: "Data", comment: "New" });
    let data = share(await ctx.store.load(), "Data");
    assert.deepEqual(data, { ...initial.shares[0], comment: "New" });

    await editShare(ctx, { name: "Data", browseable: false });
    data = share(await ctx.store.load(), "Data");
    assert.deepEqual(data, { ...initial.shares[0], comment: "New", browseable: false });

    await editShare(ctx, { name: "Data", readOnly: true });
    data = share(await ctx.store.load(), "Data");
    assert.deepEqual(data, {
      ...initial.shares[0],
      comment: "New",
      browseable: false,
      readOnly: true,
    });
  });
});

test("editShare has no way to change name or folder", async () => {
  await withContext(initial, async (ctx) => {
    await editShare(ctx, { name: "Data", path: "other", newName: "X" } as never);
    const config = await ctx.store.load();
    assert.equal(share(config, "Data")?.path, "data");
    assert.equal(config.shares[0]?.name, "Data");
  });
});

test("editShare with an empty comment removes the comment", async () => {
  await withContext(initial, async (ctx) => {
    await editShare(ctx, { name: "Data", comment: "" });
    assert.equal(share(await ctx.store.load(), "Data")?.comment, "");
  });
});

test("editShare refuses a bad comment and an unknown share", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(editShare(ctx, { name: "Data", comment: "a\nb" }), "invalid", "comment");
    await rejectsWith(editShare(ctx, { name: "Nope", comment: "x" }), "not-found");
    assert.deepEqual(ctx.calls, []);
  });
});

test("editShare disconnects the share when it becomes read-only, once", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await editShare(ctx, { name: "data", readOnly: true }), []);
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
    assert.deepEqual(ctx.calls[1]?.args, ["share-disconnect", "Data"]);
    ctx.calls.length = 0;
    assert.deepEqual(await editShare(ctx, { name: "Data", readOnly: true }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
});

test("editShare notes access-after-reconnect only when a user has rw", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await editShare(ctx, { name: "Media", readOnly: false });
    assert.deepEqual(notices, [{ level: "note", code: "access-after-reconnect", share: "Media" }]);
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
  const readers: Config = {
    ...initial,
    shares: [
      {
        ...(initial.shares[1] as NonNullable<(typeof initial.shares)[1]>),
        access: [{ user: "tv", level: "r" }],
      },
    ],
  };
  await withContext(readers, async (ctx) => {
    assert.deepEqual(await editShare(ctx, { name: "Media", readOnly: false }), []);
  });
});

test("editShare for a comment or visibility disconnects nobody", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await editShare(ctx, { name: "Data", comment: "x", browseable: false }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
});

test("editShare with nothing changed only applies", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await editShare(ctx, { name: "Data" }), []);
    assert.deepEqual(await editShare(ctx, { name: "Data", comment: "Files", readOnly: false }), []);
    assert.deepEqual(ctx.commands(), ["apply", "apply"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("editShare restores config.json when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(editShare(ctx, { name: "Data", readOnly: true }));
    assert.deepEqual(content(await ctx.store.load()), content(initial));
    assert.ok(!ctx.commands().includes("share-disconnect"));
  });
});

const withMac: Config = {
  ...initial,
  shares: [
    ...initial.shares,
    {
      name: "Mac",
      path: "backup/mac",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [{ user: "alice", level: "rw" }],
      timeMachineGB: 500,
    },
  ],
};

/** The folder of a share. The fake share-mkdir creates nothing. */
async function shareFolder(ctx: TestContext, path: string): Promise<string> {
  const folder = join(ctx.sharesDir, path);
  await mkdir(folder, { recursive: true });
  return folder;
}

/** A backup as Samba counts it, with band files of 100 GB each. */
async function backup(folder: string, bands: number): Promise<void> {
  const bundle = join(folder, "Mac.sparsebundle");
  await mkdir(join(bundle, "bands"), { recursive: true });
  for (let i = 0; i < bands; i++) await writeFile(join(bundle, "bands", String(i)), "");
  const info = "<key>band-size</key>\n<integer>100000000000</integer>\n";
  await writeFile(join(bundle, "Info.plist"), info);
}

const free300 = async () => 300 * 1_000_000_000;
const overSpace = (share: string, limitGB: number, roomGB: number) => ({
  level: "warning",
  code: "limit-over-space",
  share,
  limitGB,
  roomGB,
});

/** Refused: nothing was called and nothing was stored. */
async function refuses(
  ctx: TestContext,
  change: Promise<unknown>,
  code: string,
  field: string,
): Promise<string> {
  const error = await rejectsWith(change, code, field);
  assert.deepEqual(ctx.calls, []);
  assert.deepEqual(await ctx.store.load(), withMac);
  return error.message;
}

test("addShare with a limit stores and applies a Time Machine share", async () => {
  await withContext(initial, async (ctx) => {
    await shareFolder(ctx, "Mac");
    assert.deepEqual(await addShare(ctx, { name: "Mac", timeMachine: { limitGB: " 500 " } }), []);
    assert.deepEqual(ctx.commands(), ["share-mkdir", "apply"]);
    assert.equal(share(await ctx.store.load(), "Mac")?.timeMachineGB, 500);
    assert.match(ctx.calls[1]?.stdin ?? "", /fruit:time machine max size = 500000000000\n/);
  });
});

test("addShare of an ordinary share adds no Time Machine field", async () => {
  await withContext(initial, async (ctx) => {
    await shareFolder(ctx, "Photos");
    await addShare(ctx, { name: "Photos" });
    const added = share(await ctx.store.load(), "Photos");
    assert.ok(added !== undefined);
    assert.ok(!("timeMachineGB" in added) && !("timeMachine" in added));
  });
});

test("addShare refuses a bad limit, read-only and an overlapping folder", async () => {
  await withContext(withMac, async (ctx) => {
    for (const timeMachineGB of ["0", "1.5", "500 GB", ""]) {
      const change = addShare(ctx, { name: "New", timeMachine: { limitGB: timeMachineGB } });
      await refuses(ctx, change, "invalid", "timeMachineGB");
    }
    const readOnly = addShare(ctx, {
      name: "New",
      timeMachine: { limitGB: "500" },
      readOnly: true,
    });
    await refuses(ctx, readOnly, "invalid", "readOnly");

    const onData = addShare(ctx, { name: "New", path: "data", timeMachine: { limitGB: "500" } });
    assert.match(await refuses(ctx, onData, "conflict", "path"), /^the folder must not .*'Data'/);
    const inMac = addShare(ctx, { name: "New", path: "backup/mac/inside" });
    assert.match(await refuses(ctx, inMac, "conflict", "path"), /^the folder must not .*'Mac'/);
  });
});

test("editShare changes the limit with a note and disconnects nobody", async () => {
  await withContext(withMac, async (ctx) => {
    await shareFolder(ctx, "backup/mac");
    const notices = await editShare(ctx, { name: "mac", timeMachine: { limitGB: "600" } });
    assert.deepEqual(notices, [{ level: "note", code: "limit-after-reconnect", share: "Mac" }]);
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.equal(share(await ctx.store.load(), "Mac")?.timeMachineGB, 600);
  });
});

test("editShare gives no note for the same limit or only a comment", async () => {
  await withContext(withMac, async (ctx) => {
    await shareFolder(ctx, "backup/mac");
    assert.deepEqual(await editShare(ctx, { name: "Mac", timeMachine: { limitGB: "500" } }), []);
    assert.deepEqual(await editShare(ctx, { name: "Mac", comment: "Backups" }), []);
    assert.deepEqual(ctx.commands(), ["apply", "apply"]);
    assert.equal(share(await ctx.store.load(), "Mac")?.timeMachineGB, 500);
  });
});

test("editShare refuses a bad limit and read-only for Time Machine", async () => {
  await withContext(withMac, async (ctx) => {
    for (const limitGB of ["0", "", "no-limit", "off"]) {
      const bad = editShare(ctx, { name: "Mac", timeMachine: { limitGB } });
      await refuses(ctx, bad, "invalid", "timeMachineGB");
    }
    const readOnly = editShare(ctx, { name: "Mac", readOnly: true });
    assert.equal(
      await refuses(ctx, readOnly, "invalid", "readOnly"),
      "a Time Machine share cannot be read-only, because a Mac must be able to write. Turn Time Machine off first",
    );
  });
});

test("a new limit is compared with the free space and the share's backups", async () => {
  await withContext(withMac, async (ctx) => {
    await backup(await shareFolder(ctx, "backup/mac"), 4);
    ctx.freeBytes = free300;
    const note = { level: "note", code: "limit-after-reconnect", share: "Mac" };
    for (const timeMachineGB of ["600", "700"]) {
      assert.deepEqual(
        await editShare(ctx, { name: "Mac", timeMachine: { limitGB: timeMachineGB } }),
        [note],
      );
    }
    assert.deepEqual(await editShare(ctx, { name: "Mac", timeMachine: { limitGB: "701" } }), [
      note,
      overSpace("Mac", 701, 700),
    ]);
  });
});

test("a new Time Machine share warns about a limit over the free space", async () => {
  for (const [limit, expected] of [
    ["300", []],
    ["301", [overSpace("New", 301, 300)]],
  ] as const) {
    await withContext(initial, async (ctx) => {
      await shareFolder(ctx, "New");
      ctx.freeBytes = free300;
      assert.deepEqual(
        await addShare(ctx, { name: "New", timeMachine: { limitGB: limit } }),
        expected,
      );
    });
  }
});

test("a new Time Machine share warns about other files, after the owner of the folder", async () => {
  await withContext(initial, async (ctx) => {
    await writeFile(join(await shareFolder(ctx, "New"), "a.txt"), "");
    ctx.freeBytes = free300;
    ctx.output("share-mkdir", "exists 0:0 755 ok\n");
    const notices = await addShare(ctx, { name: "New", timeMachine: { limitGB: "301" } });
    assert.deepEqual(
      notices.map((notice) => notice.code),
      ["folder-not-owned", "limit-over-space", "other-files"],
    );
    assert.ok(share(await ctx.store.load(), "New"));
  });
});

test("a new Time Machine share on a folder with only backups gives no warning", async () => {
  await withContext(initial, async (ctx) => {
    await backup(await shareFolder(ctx, "New"), 1);
    assert.deepEqual(await addShare(ctx, { name: "New", timeMachine: { limitGB: "500" } }), []);
  });
});

test("a change without a new limit looks at nothing", async () => {
  await withContext(withMac, async (ctx) => {
    await writeFile(join(await shareFolder(ctx, "backup/mac"), "a.txt"), "");
    ctx.freeBytes = async () => 0;
    assert.deepEqual(await editShare(ctx, { name: "Mac", comment: "Backups" }), []);
  });
});

test("a disk that cannot be read gives no warning, and the change is made", async () => {
  await withContext(withMac, async (ctx) => {
    await shareFolder(ctx, "backup/mac");
    await shareFolder(ctx, "New");
    ctx.freeBytes = async () => {
      throw new Error("statfs failed");
    };
    assert.deepEqual(await editShare(ctx, { name: "Mac", timeMachine: { limitGB: "900" } }), [
      { level: "note", code: "limit-after-reconnect", share: "Mac" },
    ]);
    assert.deepEqual(await addShare(ctx, { name: "New", timeMachine: { limitGB: "900" } }), []);
    const config = await ctx.store.load();
    assert.equal(share(config, "Mac")?.timeMachineGB, 900);
    assert.equal(share(config, "New")?.timeMachineGB, 900);
  });
});

test("deleteShare removes the share, applies first and then disconnects", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await deleteShare(ctx, { name: "data" }), []);
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
    assert.deepEqual(ctx.calls[1]?.args, ["share-disconnect", "Data"]);
    const config = await ctx.store.load();
    assert.equal(share(config, "Data"), undefined);
    assert.equal(config.shares.length, 2);
    assert.ok(!ctx.calls[0]?.stdin.includes("[Data]"));
  });
});

test("deleteShare of an unknown share gives not-found", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(deleteShare(ctx, { name: "Nope" }), "not-found");
    assert.deepEqual(ctx.calls, []);
  });
});

test("deleteShare restores config.json when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(deleteShare(ctx, { name: "Data" }));
    assert.deepEqual(content(await ctx.store.load()), content(initial));
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
});

for (const level of ["r", "rw"] as const) {
  test(`grantAccess gives a first access with ${level} without notice or disconnect`, async () => {
    await withContext(initial, async (ctx) => {
      assert.deepEqual(await grantAccess(ctx, { share: "Open", user: "alice", level }), []);
      assert.deepEqual(ctx.commands(), ["apply"]);
      assert.deepEqual(share(await ctx.store.load(), "Open")?.access, [{ user: "alice", level }]);
    });
  });
}

test("grantAccess r to rw notes access-after-reconnect, but not on a read-only share", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await grantAccess(ctx, { share: "Data", user: "tv", level: "rw" });
    assert.deepEqual(notices, [{ level: "note", code: "access-after-reconnect", share: "Data" }]);
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
  const readOnly: Config = {
    ...initial,
    shares: [
      {
        ...(initial.shares[1] as NonNullable<(typeof initial.shares)[1]>),
        access: [{ user: "tv", level: "r" }],
      },
    ],
  };
  await withContext(readOnly, async (ctx) => {
    assert.deepEqual(await grantAccess(ctx, { share: "Media", user: "tv", level: "rw" }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
  });
});

test("grantAccess rw to r disconnects the user", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await grantAccess(ctx, { share: "Data", user: "alice", level: "r" }), []);
    assert.deepEqual(ctx.commands(), ["apply", "user-disconnect"]);
    assert.deepEqual(ctx.calls[1]?.args, ["user-disconnect", "alice"]);
    assert.equal(
      share(await ctx.store.load(), "Data")?.access.find((e) => e.user === "alice")?.level,
      "r",
    );
  });
});

test("grantAccess with the same level only applies", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await grantAccess(ctx, { share: "Data", user: "alice", level: "rw" }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("grantAccess refuses unknown names and levels", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(grantAccess(ctx, { share: "Data", user: "bob", level: "r" }), "not-found");
    await rejectsWith(grantAccess(ctx, { share: "Nope", user: "alice", level: "r" }), "not-found");
    await rejectsWith(
      grantAccess(ctx, { share: "Data", user: "alice", level: "admin" as never }),
      "invalid",
      "level",
    );
    assert.deepEqual(ctx.calls, []);
  });
});

test("grantAccess stores names with the spelling in config.json", async () => {
  await withContext(initial, async (ctx) => {
    await grantAccess(ctx, { share: "open", user: "ALICE", level: "r" });
    const config = await ctx.store.load();
    assert.equal(config.shares[2]?.name, "Open");
    assert.deepEqual(config.shares[2]?.access, [{ user: "alice", level: "r" }]);
    await grantAccess(ctx, { share: "DATA", user: "Alice", level: "r" });
    assert.deepEqual(
      share(await ctx.store.load(), "Data")?.access.filter((e) => e.user === "alice"),
      [{ user: "alice", level: "r" }],
    );
  });
});

test("grantAccess restores config.json when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(grantAccess(ctx, { share: "Open", user: "alice", level: "r" }));
    assert.deepEqual(content(await ctx.store.load()), content(initial));
  });
});

test("revokeAccess removes the entry and disconnects the user", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await revokeAccess(ctx, { share: "data", user: "TV" }), []);
    assert.deepEqual(ctx.commands(), ["apply", "user-disconnect"]);
    assert.deepEqual(ctx.calls[1]?.args, ["user-disconnect", "tv"]);
    assert.deepEqual(share(await ctx.store.load(), "Data")?.access, [
      { user: "alice", level: "rw" },
    ]);
  });
});

test("revokeAccess for a user without access only applies", async () => {
  await withContext(initial, async (ctx) => {
    assert.deepEqual(await revokeAccess(ctx, { share: "Open", user: "alice" }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.deepEqual(await ctx.store.load(), initial);
  });
});

test("revokeAccess refuses unknown names", async () => {
  await withContext(initial, async (ctx) => {
    await rejectsWith(revokeAccess(ctx, { share: "Data", user: "bob" }), "not-found");
    await rejectsWith(revokeAccess(ctx, { share: "Nope", user: "alice" }), "not-found");
    assert.deepEqual(ctx.calls, []);
  });
});

test("an interrupted revoke is completed by running it again", async () => {
  const interrupted: Config = {
    ...initial,
    shares: [
      {
        ...(initial.shares[0] as NonNullable<(typeof initial.shares)[0]>),
        access: [{ user: "alice", level: "rw" }],
      },
    ],
  };
  await withContext(interrupted, async (ctx) => {
    assert.deepEqual(await revokeAccess(ctx, { share: "Data", user: "tv" }), []);
    assert.deepEqual(ctx.commands(), ["apply"]);
    const conf = ctx.calls[0]?.stdin ?? "";
    assert.equal(conf, renderSmbConf(interrupted));
    const section = conf.slice(conf.indexOf("[Data]"));
    assert.ok(!section.includes("tv"));
    assert.deepEqual(await ctx.store.load(), interrupted);
  });
  await withContext(interrupted, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(revokeAccess(ctx, { share: "Data", user: "tv" }));
  });
});

test("exit code 3 from a disconnect gives disconnect-failed and the change stays", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-disconnect", 3);
    assert.deepEqual(await deleteShare(ctx, { name: "Data" }), [
      { level: "warning", code: "disconnect-failed", target: "share", name: "Data" },
    ]);
    assert.equal(share(await ctx.store.load(), "Data"), undefined);
  });
  await withContext(initial, async (ctx) => {
    ctx.fail("share-disconnect", 3);
    assert.deepEqual(await editShare(ctx, { name: "Data", readOnly: true }), [
      { level: "warning", code: "disconnect-failed", target: "share", name: "Data" },
    ]);
    assert.equal(share(await ctx.store.load(), "Data")?.readOnly, true);
  });
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disconnect", 3);
    assert.deepEqual(await revokeAccess(ctx, { share: "Data", user: "tv" }), [
      { level: "warning", code: "disconnect-failed", target: "user", name: "tv" },
    ]);
    assert.equal(share(await ctx.store.load(), "Data")?.access.length, 1);
  });
  await withContext(initial, async (ctx) => {
    ctx.fail("user-disconnect", 3);
    assert.deepEqual(await grantAccess(ctx, { share: "Data", user: "alice", level: "r" }), [
      { level: "warning", code: "disconnect-failed", target: "user", name: "alice" },
    ]);
  });
});

const applyWarning = (text: string) => ({ level: "warning", code: "apply-warning", text });
const failedDisconnect = (target: "user" | "share", name: string) => ({
  level: "warning",
  code: "disconnect-failed",
  target,
  name,
});

test("every change to a share returns what apply warned about first", async () => {
  const warned = applyWarning("something failed");
  const run = async (config: Config, change: (ctx: TestContext) => Promise<unknown>) => {
    let notices: unknown;
    await withContext(config, async (ctx) => {
      ctx.warn("apply", "warning: something failed\n");
      ctx.fail("share-disconnect", 3);
      ctx.fail("user-disconnect", 3);
      notices = await change(ctx);
      assert.ok(ctx.commands().includes("apply"));
      assert.notDeepEqual(await ctx.store.load(), config);
    });
    return notices;
  };

  assert.deepEqual(await run(initial, (ctx) => addShare(ctx, { name: "Photos" })), [warned]);
  assert.deepEqual(await run(initial, (ctx) => editShare(ctx, { name: "Data", comment: "new" })), [
    warned,
  ]);
  assert.deepEqual(await run(initial, (ctx) => editShare(ctx, { name: "Data", readOnly: true })), [
    warned,
    failedDisconnect("share", "Data"),
  ]);
  assert.deepEqual(
    await run(withMac, (ctx) => editShare(ctx, { name: "Mac", timeMachine: { limitGB: "600" } })),
    [warned, { level: "note", code: "limit-after-reconnect", share: "Mac" }],
  );
  assert.deepEqual(await run(initial, (ctx) => deleteShare(ctx, { name: "Data" })), [
    warned,
    failedDisconnect("share", "Data"),
  ]);
  assert.deepEqual(
    await run(initial, (ctx) => grantAccess(ctx, { share: "Data", user: "alice", level: "r" })),
    [warned, failedDisconnect("user", "alice")],
  );
  assert.deepEqual(await run(initial, (ctx) => revokeAccess(ctx, { share: "Data", user: "tv" })), [
    warned,
    failedDisconnect("user", "tv"),
  ]);
});

test("a long warning from apply is cut to 300 characters", async () => {
  await withContext(initial, async (ctx) => {
    ctx.warn("apply", `warning: ${"x".repeat(1000)}\n`);
    assert.deepEqual(await addShare(ctx, { name: "Photos" }), [applyWarning("x".repeat(300))]);
  });
});

const withMedia = (ctx: TestContext): void => {
  ctx.storages = [...ctx.storages, { name: "media", dir: join(ctx.dir, "media") }];
};

test("addShare writes the storage only for another one than shares", async () => {
  await withContext(initial, async (ctx) => {
    withMedia(ctx);
    await addShare(ctx, { name: "One", storage: "shares" });
    await addShare(ctx, { name: "Two", storage: "MEDIA" });
    const config = await ctx.store.load();
    assert.ok(!("storage" in (share(config, "One") ?? {})));
    assert.equal(share(config, "Two")?.storage, "media");
    assert.deepEqual(
      ctx.calls.filter((call) => call.command === "share-mkdir").map((call) => call.args),
      [
        ["share-mkdir", "shares", "One"],
        ["share-mkdir", "media", "Two"],
      ],
    );
  });
});

test("addShare with a wrong or missing storage changes nothing", async () => {
  await withContext(initial, async (ctx) => {
    withMedia(ctx);
    const before = await ctx.store.load();
    for (const storage of [undefined, "nothing"]) {
      await assert.rejects(addShare(ctx, { name: "New", storage }), { field: "storage" });
    }
    assert.deepEqual(ctx.commands(), []);
    assert.deepEqual(await ctx.store.load(), before);
  });
});

test("two Time Machine shares may have the same folder in two storages", async () => {
  await withContext(initial, async (ctx) => {
    withMedia(ctx);
    const input = { path: "same", timeMachine: { limitGB: "1" } };
    await addShare(ctx, { name: "One", storage: "shares", ...input });
    await addShare(ctx, { name: "Two", storage: "media", ...input });
    await assert.rejects(addShare(ctx, { name: "Three", storage: "media", ...input }), {
      field: "path",
    });
    assert.equal((await ctx.store.load()).shares.filter((s) => s.path === "same").length, 2);
  });
});

test("addShare is refused in a storage whose disk is probably not mounted", async () => {
  await withContext(initial, async (ctx) => {
    withMedia(ctx);
    // Nothing of "shares" is there.
    ctx.folderMissing = async (dir) => dir === ctx.sharesDir;
    const before = await ctx.store.load();
    await assert.rejects(addShare(ctx, { name: "New", storage: "shares" }), (error: unknown) => {
      assert.ok(error instanceof ServiceError);
      assert.equal(error.code, "conflict");
      assert.equal(error.field, undefined);
      assert.match(error.message, /^the disk of the storage 'shares' .* is probably not mounted/);
      return true;
    });
    assert.deepEqual(ctx.commands(), []);
    assert.deepEqual(await ctx.store.load(), before);

    await addShare(ctx, { name: "New", storage: "media" });
    assert.equal(share(await ctx.store.load(), "New")?.storage, "media");
  });
});

const withEndless: Config = {
  ...withMac,
  shares: withMac.shares.map((entry) => {
    const { timeMachineGB, ...rest } = entry;
    return entry.name === "Mac" ? { ...rest, timeMachine: true as const } : entry;
  }),
};

test("editShare gives a Time Machine share without a limit one, in place of the field", async () => {
  await withContext(withEndless, async (ctx) => {
    await backup(await shareFolder(ctx, "backup/mac"), 4);
    ctx.freeBytes = free300;
    assert.deepEqual(await editShare(ctx, { name: "Mac", timeMachine: { limitGB: "800" } }), [
      { level: "note", code: "limit-after-reconnect", share: "Mac" },
      overSpace("Mac", 800, 700),
    ]);
    const stored = share(await ctx.store.load(), "Mac");
    assert.equal(stored?.timeMachineGB, 800);
    assert.ok(stored && !("timeMachine" in stored));
  });
});

test("other edits leave Time Machine without a limit as it is, and it is never read-only", async () => {
  await withContext(withEndless, async (ctx) => {
    await shareFolder(ctx, "backup/mac");
    ctx.freeBytes = async () => 0;
    await assert.rejects(editShare(ctx, { name: "Mac", readOnly: true }), /cannot be read-only/);
    assert.equal(ctx.calls.length, 0);
    assert.deepEqual(await editShare(ctx, { name: "Mac", comment: "Backups" }), []);
    const stored = share(await ctx.store.load(), "Mac");
    assert.equal(stored?.timeMachine, true);
    assert.ok(stored && !("timeMachineGB" in stored));
    assert.match(ctx.calls.at(-1)?.stdin ?? "", /fruit:time machine = yes\n/);
  });
});

type Setting = "off" | "endless" | "limited" | "other";

const SETTINGS = {
  off: false,
  endless: {},
  limited: { limitGB: "500" },
  other: { limitGB: "600" },
} as const;

const FIELDS = {
  off: {},
  endless: { timeMachine: true },
  limited: { timeMachineGB: 500 },
  other: { timeMachineGB: 600 },
} as const;

/** "Open" has nobody with access, and here a file, so that every warning can be given. */
const openAs = (setting: Setting): Config => ({
  ...initial,
  shares: initial.shares.map((entry) =>
    entry.name === "Open" ? { ...entry, ...FIELDS[setting] } : entry,
  ),
});

const openNote = (code: string) => ({ level: "note", code, share: "Open" });
const turnedOn = [openNote("time-machine-after-reconnect"), openNote("time-machine-needs-writer")];
const newSize = openNote("limit-after-reconnect");
const tooLarge = (limitGB: number) => overSpace("Open", limitGB, 300);
const otherFiles = { level: "warning", code: "other-files", share: "Open" };

const CHANGES: [from: Setting, to: Setting, disconnected: boolean, notices: object[]][] = [
  ["off", "off", false, []],
  ["off", "endless", false, turnedOn],
  ["off", "limited", false, [...turnedOn, tooLarge(500), otherFiles]],
  ["endless", "off", true, []],
  ["endless", "endless", false, []],
  ["endless", "limited", false, [newSize, tooLarge(500), otherFiles]],
  ["limited", "off", true, []],
  ["limited", "endless", false, [newSize]],
  ["limited", "limited", false, []],
  ["limited", "other", false, [newSize, tooLarge(600)]],
];

for (const [from, to, disconnected, expected] of CHANGES) {
  test(`editShare changes Time Machine from ${from} to ${to}`, async () => {
    await withContext(openAs(from), async (ctx) => {
      await writeFile(join(await shareFolder(ctx, "open"), "a.txt"), "");
      ctx.freeBytes = free300;
      const notices = await editShare(ctx, { name: "Open", timeMachine: SETTINGS[to] });
      assert.deepEqual(notices, expected);
      assert.deepEqual(ctx.commands(), disconnected ? ["apply", "share-disconnect"] : ["apply"]);
      // Exactly the fields of the new setting, and no field that is undefined.
      assert.deepEqual(share(await ctx.store.load(), "Open"), share(openAs(to), "Open"));
      const smbConf = ctx.calls[0]?.stdin ?? "";
      assert.equal(smbConf.includes("fruit:time machine = yes"), to !== "off");
    });
  });
}

test("editShare says that a writer is missing only when no enabled user has read/write access", async () => {
  await withContext(initial, async (ctx) => {
    await shareFolder(ctx, "data");
    assert.deepEqual(await editShare(ctx, { name: "Data", timeMachine: {} }), [
      { level: "note", code: "time-machine-after-reconnect", share: "Data" },
    ]);
  });
  const readers: Config = {
    ...initial,
    shares: initial.shares.map((entry) =>
      entry.name === "Open" ? { ...entry, access: [{ user: "tv", level: "r" as const }] } : entry,
    ),
  };
  await withContext(readers, async (ctx) => {
    await shareFolder(ctx, "open");
    assert.deepEqual(await editShare(ctx, { name: "Open", timeMachine: {} }), turnedOn);
  });
  // "old" is disabled, so it counts for nothing, alone or beside an enabled user.
  const withDisabled = (access: Config["shares"][number]["access"]): Config => ({
    ...initial,
    users: [...initial.users, { ...tv, name: "old", enabled: false }],
    shares: initial.shares.map((entry) => (entry.name === "Open" ? { ...entry, access } : entry)),
  });
  await withContext(withDisabled([{ user: "old", level: "rw" }]), async (ctx) => {
    await shareFolder(ctx, "open");
    assert.deepEqual(await editShare(ctx, { name: "Open", timeMachine: {} }), turnedOn);
  });
  const both = withDisabled([
    { user: "old", level: "rw" },
    { user: "alice", level: "rw" },
  ]);
  await withContext(both, async (ctx) => {
    await shareFolder(ctx, "open");
    assert.deepEqual(await editShare(ctx, { name: "Open", timeMachine: {} }), [
      openNote("time-machine-after-reconnect"),
    ]);
  });
});

test("editShare turns Time Machine off and makes the share read-only in one change", async () => {
  await withContext(withMac, async (ctx) => {
    await shareFolder(ctx, "backup/mac");
    const change = { name: "Mac", timeMachine: false, readOnly: true } as const;
    assert.deepEqual(await editShare(ctx, change), []);
    // Once, although both changes close the connections.
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
    const stored = share(await ctx.store.load(), "Mac");
    assert.equal(stored?.readOnly, true);
    assert.ok(stored && !("timeMachine" in stored) && !("timeMachineGB" in stored));
  });
});

test("editShare makes a share writable and turns Time Machine on in one change", async () => {
  await withContext(initial, async (ctx) => {
    await shareFolder(ctx, "media");
    const change = { name: "Media", readOnly: false, timeMachine: { limitGB: "500" } };
    assert.deepEqual(await editShare(ctx, change), [
      { level: "note", code: "access-after-reconnect", share: "Media" },
      { level: "note", code: "time-machine-after-reconnect", share: "Media" },
    ]);
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.equal(share(await ctx.store.load(), "Media")?.timeMachineGB, 500);
  });
});

/** Refused: nothing was called and config.json is as it was. */
async function unchanged(
  config: Config,
  change: (ctx: TestContext) => Promise<unknown>,
  code: string,
  field: string,
  message: string,
): Promise<void> {
  await withContext(config, async (ctx) => {
    const error = await rejectsWith(change(ctx), code, field);
    assert.equal(error.message, message);
    assert.deepEqual(ctx.calls, []);
    assert.deepEqual(await ctx.store.load(), config);
  });
}

test("Time Machine is refused for a share that is read-only after the change", async () => {
  await unchanged(
    initial,
    (ctx) => editShare(ctx, { name: "Media", timeMachine: {} }),
    "invalid",
    "timeMachine",
    "'Media' is read-only, and a Mac must be able to write. Make the share writable first",
  );
  await unchanged(
    initial,
    (ctx) => editShare(ctx, { name: "Data", readOnly: true, timeMachine: {} }),
    "invalid",
    "readOnly",
    "a Time Machine share cannot be read-only, because a Mac must be able to write. Turn Time Machine off first",
  );
});

const overlapping: Config = {
  ...initial,
  shares: [
    ...initial.shares,
    {
      name: "Inner",
      path: "data/inner",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [],
    },
  ],
};

test("Time Machine is refused for a share that overlaps with another one", async () => {
  for (const [name, other, otherFolder] of [
    ["Data", "Inner", "/shares/data/inner"],
    ["Inner", "Data", "/shares/data"],
  ] as const) {
    await unchanged(
      overlapping,
      (ctx) => editShare(ctx, { name, timeMachine: { limitGB: "500" } }),
      "conflict",
      "timeMachine",
      `the folder of '${name}' is also the folder of the share '${other}' (${otherFolder}), or inside or above it. A Time Machine share must have its folder for itself`,
    );
  }
});

test("addShare takes Time Machine off, without a limit and with one", async () => {
  await withContext(initial, async (ctx) => {
    await writeFile(join(await shareFolder(ctx, "Endless"), "a.txt"), "");
    ctx.freeBytes = free300;
    await addShare(ctx, { name: "Plain", timeMachine: false });
    assert.deepEqual(await addShare(ctx, { name: "Endless", timeMachine: {} }), []);
    await addShare(ctx, { name: "Limited", timeMachine: { limitGB: "5" } });
    const config = await ctx.store.load();
    const fields = (name: string) =>
      Object.keys(share(config, name) ?? {}).filter((key) => key.startsWith("timeMachine"));
    assert.deepEqual(fields("Plain"), []);
    assert.deepEqual(fields("Endless"), ["timeMachine"]);
    assert.deepEqual(fields("Limited"), ["timeMachineGB"]);
    assert.ok(!ctx.commands().includes("share-disconnect"));
  });
  await withContext(initial, async (ctx) => {
    const readOnly = addShare(ctx, { name: "New", readOnly: true, timeMachine: {} });
    await rejectsWith(readOnly, "invalid", "readOnly");
    await rejectsWith(addShare(ctx, { name: "New", path: "data", timeMachine: {} }), "conflict");
    assert.deepEqual(ctx.calls, []);
  });
});
