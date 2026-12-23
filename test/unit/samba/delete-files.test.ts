import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Config, Share } from "../../../src/config/schema.ts";
import { ServiceError } from "../../../src/errors.ts";
import { describeNotice } from "../../../src/samba/notices.ts";
import { deleteShare, editShare, filesOutcome } from "../../../src/samba/shares.ts";
import { content, context, type TestContext } from "./context.ts";

const SET_ASIDE = ".sambadrome-deleting-abc123";

const share = (name: string, path: string): Share => ({
  name,
  path,
  comment: "",
  browseable: true,
  readOnly: false,
  access: [],
});

const config = (...shares: Share[]): Config => ({ version: 1, revision: 4, shares, users: [] });

const initial = config(share("Data", "data"), share("Media", "media"));

async function withContext(start: Config, run: (ctx: TestContext) => Promise<void>): Promise<void> {
  const ctx = await context(start);
  try {
    ctx.output("share-setaside", `${SET_ASIDE}\n`);
    await run(ctx);
  } finally {
    await ctx.cleanup();
  }
}

const remove = (ctx: TestContext, name = "Data") => deleteShare(ctx, { name, deleteFiles: true });

/** The deletion is refused, and neither the share nor smbctl has been touched. */
async function refused(ctx: TestContext, message: RegExp): Promise<void> {
  const before = await ctx.store.load();
  await assert.rejects(remove(ctx), (error: unknown) => {
    assert.ok(error instanceof ServiceError);
    assert.equal(error.code, "conflict");
    assert.match(error.message, message);
    assert.match(error.message, /Nothing was changed/);
    return true;
  });
  assert.deepEqual(ctx.calls, []);
  assert.deepEqual(await ctx.store.load(), before);
}

test("deleteShare with deleteFiles applies, disconnects, sets aside and then deletes", async () => {
  await withContext(initial, async (ctx) => {
    const notices = await remove(ctx);
    assert.deepEqual(notices, []);
    assert.equal(filesOutcome(notices), "deleted");
    assert.deepEqual(
      ctx.calls.map((call) => call.args),
      [
        ["apply"],
        ["share-disconnect", "Data"],
        ["share-setaside", "shares", "data"],
        ["share-purge", "shares", SET_ASIDE],
      ],
    );
    assert.deepEqual(
      (await ctx.store.load()).shares.map((other) => other.name),
      ["Media"],
    );
  });
});

test("deleteShare runs beforePurge between setting aside and deleting", async () => {
  await withContext(initial, async (ctx) => {
    let before: string[] = [];
    await deleteShare(ctx, {
      name: "Data",
      deleteFiles: true,
      beforePurge: async () => {
        before = ctx.commands();
      },
    });
    assert.deepEqual(before, ["apply", "share-disconnect", "share-setaside"]);
    assert.equal(ctx.commands().at(-1), "share-purge");
  });
});

test("deleteShare does not run beforePurge when the files are kept", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-setaside", 2);
    await deleteShare(ctx, {
      name: "Data",
      deleteFiles: true,
      beforePurge: async () => assert.fail("nothing is deleted"),
    });
  });
});

test("deleteShare without deleteFiles leaves the folder alone, also one that others use", async () => {
  await withContext(config(share("Data", "data"), share("Copy", "data")), async (ctx) => {
    assert.deepEqual(await deleteShare(ctx, { name: "Data" }), []);
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
  });
});

test("deleteShare does not hold the lock while the files are deleted", async () => {
  await withContext(initial, async (ctx) => {
    const purge = ctx.smbctl.sharePurge.bind(ctx.smbctl);
    ctx.smbctl.sharePurge = async (storage, setAside) => {
      // Waits for the lock, and fails after 10 seconds if the deletion holds it.
      await editShare(ctx, { name: "Media", comment: "meanwhile" });
      await purge(storage, setAside);
    };
    assert.deepEqual(await remove(ctx), []);
    assert.equal((await ctx.store.load()).shares[0]?.comment, "meanwhile");
  });
});

for (const [what, path, other] of [
  ["the same folder", "data", "data"],
  ["a folder inside it", "data", "data/sub"],
  ["a folder above it", "all/data", "all"],
  ["a folder that Samba reads as the same", "My Files", "My  Files"],
] as const) {
  test(`deleteShare refuses to delete files when another share uses ${what}`, () =>
    withContext(config(share("Data", path), share("Other", other)), async (ctx) => {
      await refused(ctx, /the share 'Other' uses \/shares\//);
    }));
}

test("deleteShare does not take a folder with a longer name for one inside", async () => {
  await withContext(config(share("Data", "data"), share("Other", "data2")), async (ctx) => {
    assert.deepEqual(await remove(ctx), []);
  });
});

test("deleteShare refuses to delete the files of a folder with several spaces in a row", async () => {
  await withContext(config(share("Data", "my  data")), async (ctx) => {
    await refused(ctx, /several spaces in a row/);
  });
});

for (const [what, mount] of [
  ["is a mount point", "media/data"],
  ["has a mount point below it", "media/data/disk"],
] as const) {
  test(`deleteShare refuses to delete the files of a folder that ${what}`, async () => {
    await withContext(config(share("Data", "media/data")), async (ctx) => {
      ctx.mountPoints = async () => ["/", join(ctx.sharesDir, mount)];
      await refused(ctx, /is a mount point, or has one below it/);
    });
  });
}

test("deleteShare ignores mount points elsewhere, also above the folder", async () => {
  await withContext(config(share("Data", "media/data")), async (ctx) => {
    ctx.mountPoints = async () => [
      join(ctx.sharesDir, "media"),
      join(ctx.sharesDir, "media/data2"),
    ];
    assert.deepEqual(await remove(ctx), []);
  });
});

test("deleteShare refuses to delete the files behind a link or a file", async () => {
  await withContext(config(share("Data", "a/link/x")), async (ctx) => {
    await mkdir(join(ctx.sharesDir, "a"), { recursive: true });
    await mkdir(join(ctx.dir, "elsewhere", "x"), { recursive: true });
    await symlink(join(ctx.dir, "elsewhere"), join(ctx.sharesDir, "a/link"), "junction");
    await refused(ctx, /a link or not a folder/);
  });
  await withContext(config(share("Data", "file")), async (ctx) => {
    await mkdir(ctx.sharesDir, { recursive: true });
    await writeFile(join(ctx.sharesDir, "file"), "");
    await refused(ctx, /a link or not a folder/);
  });
});

test("deleteShare keeps the files when a client could not be disconnected", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-disconnect", 3);
    const notices = await remove(ctx);
    assert.deepEqual(notices, [
      { level: "warning", code: "disconnect-failed", target: "share", name: "Data" },
      {
        level: "warning",
        code: "files-kept",
        path: "data",
        reason: "a client could not be disconnected",
      },
    ]);
    assert.equal(filesOutcome(notices), "kept");
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect"]);
    assert.equal((await ctx.store.load()).shares.length, 1);
  });
});

test("deleteShare keeps the files when the folder cannot be set aside", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-setaside", 2, "a share uses the folder /shares/data or one inside it");
    const notices = await remove(ctx);
    assert.equal(filesOutcome(notices), "kept");
    assert.deepEqual(notices.map(describeNotice), [
      {
        text: "the files in /shares/data were kept: a share uses the folder /shares/data or one inside it",
      },
    ]);
    assert.ok(!ctx.commands().includes("share-purge"));
    assert.equal((await ctx.store.load()).shares.length, 1);
  });
});

test("deleteShare keeps the files when smbctl gives an answer it does not know", async () => {
  await withContext(initial, async (ctx) => {
    ctx.output("share-setaside", "../data\n");
    assert.equal(filesOutcome(await remove(ctx)), "kept");
    assert.ok(!ctx.commands().includes("share-purge"));
  });
});

test("deleteShare says where the rest is when not all could be deleted", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("share-purge", 1, "x".repeat(1000));
    const notices = await remove(ctx);
    assert.equal(filesOutcome(notices), "partly");
    assert.deepEqual(notices, [
      { level: "warning", code: "files-left", path: SET_ASIDE, reason: "x".repeat(300) },
    ]);
    assert.match(
      describeNotice(notices[0] as (typeof notices)[0]).text,
      /What is left is in \/shares\/\.sambadrome-deleting-abc123/,
    );
  });
});

test("deleteShare of a share without a folder has nothing to delete", async () => {
  await withContext(initial, async (ctx) => {
    ctx.output("share-setaside", "");
    assert.deepEqual(await remove(ctx), []);
    assert.deepEqual(ctx.commands(), ["apply", "share-disconnect", "share-setaside"]);
  });
});

test("deleteShare touches no file when apply fails", async () => {
  await withContext(initial, async (ctx) => {
    ctx.fail("apply", 1);
    await assert.rejects(remove(ctx));
    assert.deepEqual(ctx.commands(), ["apply"]);
    assert.deepEqual(content(await ctx.store.load()), content(initial));
  });
});

const inMedia: Share = { ...share("Films", "data"), storage: "media" };
const withMedia = config(share("Data", "data"), inMedia);

test("deleteShare deletes the files in the storage of the share", async () => {
  await withContext(withMedia, async (ctx) => {
    ctx.storages = [...ctx.storages, { name: "media", dir: join(ctx.dir, "media") }];
    assert.deepEqual(await remove(ctx, "Films"), []);
    assert.deepEqual(ctx.calls.map((call) => call.args).slice(2), [
      ["share-setaside", "media", "data"],
      ["share-purge", "media", SET_ASIDE],
    ]);
  });
});

test("a notice about files in another storage names its folder", async () => {
  await withContext(withMedia, async (ctx) => {
    ctx.storages = [...ctx.storages, { name: "media", dir: join(ctx.dir, "media") }];
    ctx.fail("share-purge", 1, "no");
    const notices = await remove(ctx, "Films");
    assert.deepEqual(notices, [
      { level: "warning", code: "files-left", path: SET_ASIDE, storage: "media", reason: "no" },
    ]);
    assert.match(
      describeNotice(notices[0] as (typeof notices)[0]).text,
      /What is left is in \/storage\/media\/\.sambadrome-deleting-abc123/,
    );
    assert.equal(
      describeNotice({ level: "warning", code: "files-kept", path: "a", reason: "no" }).text,
      "the files in /shares/a were kept: no",
    );
  });
});

test("the files of a share in a storage that is gone cannot be deleted", async () => {
  await withContext(withMedia, async (ctx) => {
    const before = await ctx.store.load();
    await assert.rejects(
      remove(ctx, "Films"),
      /nothing is mounted at \/storage\/media now, so the files of 'Films' cannot be deleted/,
    );
    assert.deepEqual(ctx.calls, []);
    assert.deepEqual(await ctx.store.load(), before);
    // Without its files it can be deleted.
    await deleteShare(ctx, { name: "Films" });
    assert.equal((await ctx.store.load()).shares.length, 1);
  });
});

test("the files are not deleted when the disk is probably not mounted", async () => {
  await withContext(initial, async (ctx) => {
    ctx.folderMissing = async () => true;
    await refused(ctx, /^the disk of the storage 'shares' is probably not mounted on the host, so/);
    await deleteShare(ctx, { name: "Data" });
    assert.deepEqual(
      (await ctx.store.load()).shares.map((other) => other.name),
      ["Media"],
    );
  });
});

test("the files of a share whose folder is gone are deleted when another folder is there", async () => {
  await withContext(initial, async (ctx) => {
    ctx.folderMissing = async (dir, folder) => folder === join(dir, "data");
    await remove(ctx);
    assert.deepEqual(ctx.commands(), [
      "apply",
      "share-disconnect",
      "share-setaside",
      "share-purge",
    ]);
  });
});
