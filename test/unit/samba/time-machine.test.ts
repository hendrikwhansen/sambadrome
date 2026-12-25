import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Share } from "../../../src/config/schema.ts";
import { askDisk } from "../../../src/samba/disk.ts";
import {
  hasBackups,
  hasOtherFiles,
  notCounted,
  otherFilesWarning,
  spaceWarning,
  uncountedBackup,
  usedByBackups,
} from "../../../src/samba/time-machine.ts";
import { infoPlists } from "../../info-plists.ts";
import { context } from "./context.ts";

const GB = 1_000_000_000;

/** An Info.plist with a band size of 1 GB, as Samba reads it. */
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>band-size</key>
  <integer>1000000000</integer>
</dict>
</plist>
`;
const oneLine = "<dict><key>band-size</key><integer>1000000000</integer></dict>\n";

async function inFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "sambadrome-tm-"));
  try {
    await run(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** A backup folder with band files and, unless it is left out, an Info.plist. */
async function bundle(
  folder: string,
  name: string,
  bands: number,
  info: string | undefined = plist,
): Promise<void> {
  await mkdir(join(folder, name, "bands"), { recursive: true });
  for (let i = 0; i < bands; i++) await writeFile(join(folder, name, "bands", String(i)), "");
  if (info !== undefined) await writeFile(join(folder, name, "Info.plist"), info);
}

interface Case {
  title: string;
  make: (folder: string) => Promise<unknown>;
  used?: number;
  other?: boolean;
  uncounted?: string;
}

const cases: Case[] = [
  { title: "nothing", make: async () => {} },
  { title: "a backup", make: (f) => bundle(f, "Mac.sparsebundle", 10), used: 10 },
  {
    title: "a backup whose name starts with a dot",
    make: (f) => bundle(f, ".Mac.sparsebundle", 10),
    used: 10,
  },
  {
    title: "the key and the number on one line",
    make: (f) => bundle(f, "Mac.sparsebundle", 10, oneLine),
    uncounted: "Mac.sparsebundle",
  },
  {
    title: "a name in another case",
    make: (f) => bundle(f, "Mac.SparseBundle", 10),
    uncounted: "Mac.SparseBundle",
  },
  {
    title: "a backupbundle",
    make: (f) => bundle(f, "Mac.backupbundle", 10),
    uncounted: "Mac.backupbundle",
  },
  {
    title: "no Info.plist",
    make: async (f) => {
      await mkdir(join(f, "Mac.sparsebundle", "bands"), { recursive: true });
      for (const band of ["0", "1"]) {
        await writeFile(join(f, "Mac.sparsebundle", "bands", band), "");
      }
    },
    uncounted: "Mac.sparsebundle",
  },
  {
    title: "a folder named Info.plist",
    make: async (f) => {
      await bundle(f, "Mac.sparsebundle", 2);
      await rm(join(f, "Mac.sparsebundle", "Info.plist"));
      await mkdir(join(f, "Mac.sparsebundle", "Info.plist"));
    },
    uncounted: "Mac.sparsebundle",
  },
  { title: "a backup without bands", make: (f) => bundle(f, "Mac.backupbundle", 0) },
  {
    title: "a counted backup next to one that is not",
    make: async (f) => {
      await bundle(f, "A.sparsebundle", 10);
      await bundle(f, "B.backupbundle", 1);
    },
    used: 10,
    uncounted: "B.backupbundle",
  },
  { title: "a file", make: (f) => writeFile(join(f, "a.txt"), ""), other: true },
  {
    title: "a file named like a backup",
    make: (f) => writeFile(join(f, "x.sparsebundle"), ""),
    other: true,
  },
  {
    title: ".DS_Store and lost+found",
    make: async (f) => {
      await writeFile(join(f, ".DS_Store"), "");
      await mkdir(join(f, "lost+found"));
    },
  },
];

describe("what is in the folder of a Time Machine share", () => {
  for (const { title, make, used = 0, other = false, uncounted } of cases) {
    it(title, async () => {
      await inFolder(async (folder) => {
        await make(folder);
        assert.equal(await usedByBackups(folder), used * GB);
        assert.equal(await hasOtherFiles(folder), other);
        assert.equal(await uncountedBackup(folder), uncounted);
      });
    });
  }

  for (const { title, text, bandSize } of infoPlists) {
    it(`reads an Info.plist as Samba does: ${title}`, async () => {
      await inFolder(async (folder) => {
        await bundle(folder, "Mac.sparsebundle", 10, text);
        assert.equal(await usedByBackups(folder), 10 * (bandSize ?? 0));
        const uncounted = bandSize === undefined ? "Mac.sparsebundle" : undefined;
        assert.equal(await uncountedBackup(folder), uncounted);
      });
    });
  }

  it("does not read an Info.plist that is a link", {
    skip: process.platform === "win32",
  }, async () => {
    await inFolder(async (folder) => {
      await bundle(folder, "Mac.sparsebundle", 10);
      const info = join(folder, "Mac.sparsebundle", "Info.plist");
      await rm(info);
      await writeFile(join(folder, ".elsewhere"), plist);
      await symlink(join(folder, ".elsewhere"), info);
      assert.equal(await usedByBackups(folder), 0);
      assert.equal(await uncountedBackup(folder), "Mac.sparsebundle");
    });
  });

  it("gives no warning for a folder that cannot be read", async () => {
    const ctx = await context();
    try {
      const share: Share = {
        name: "Mac",
        path: "missing",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [],
        timeMachineGB: 500,
      };
      const folder = join(ctx.sharesDir, share.path);
      await assert.rejects(usedByBackups(folder));
      await assert.rejects(hasOtherFiles(folder));
      await assert.rejects(uncountedBackup(folder));
      ctx.freeBytes = async () => 0;
      assert.deepEqual(await spaceWarning(ctx, share), []);
      assert.deepEqual(await otherFilesWarning(ctx, share), []);
      assert.equal(await notCounted(ctx, share), undefined);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("a Time Machine share in another storage", () => {
  const share: Share = {
    name: "Mac",
    path: "mac",
    storage: "media",
    comment: "",
    browseable: true,
    readOnly: false,
    access: [],
    timeMachineGB: 500,
  };

  it("is looked at in its own storage, and not at all when that is gone", async () => {
    const ctx = await context();
    try {
      const dir = join(ctx.dir, "media");
      const folder = join(dir, share.path);
      await bundle(folder, "Mac.sparsebundle", 10);
      await bundle(folder, "Old.backupbundle", 1);
      await writeFile(join(folder, "a.txt"), "");
      // The same path in "shares" has nothing to warn about.
      await mkdir(join(ctx.sharesDir, share.path), { recursive: true });
      const asked: string[] = [];
      ctx.freeBytes = async (path) => {
        asked.push(path);
        return 0;
      };

      ctx.storages = [...ctx.storages, { name: "media", dir }];
      assert.deepEqual(await spaceWarning(ctx, share), [
        { level: "warning", code: "limit-over-space", share: "Mac", limitGB: 500, roomGB: 10 },
      ]);
      assert.deepEqual(asked, [folder]);
      assert.deepEqual(await otherFilesWarning(ctx, share), [
        { level: "warning", code: "other-files", share: "Mac" },
      ]);
      assert.equal(await notCounted(ctx, share), "Old.backupbundle");

      ctx.storages = ctx.storages.filter((storage) => storage.name !== "media");
      assert.deepEqual(await spaceWarning(ctx, share), []);
      assert.deepEqual(await otherFilesWarning(ctx, share), []);
      assert.equal(await notCounted(ctx, share), undefined);
      assert.deepEqual(asked, [folder]);
    } finally {
      await ctx.cleanup();
    }
  });
});

describe("hasBackups", () => {
  // The folder is also the name of the disk, so no two tests share one.
  for (const name of ["Mac.sparsebundle", "Mac.backupbundle", "MAC.SparseBundle"]) {
    it(`finds the folder ${name}`, async () => {
      await inFolder(async (folder) => {
        await mkdir(join(folder, name));
        assert.equal(await hasBackups(folder, folder), true);
      });
    });
  }

  it("is false without a backup folder", async () => {
    await inFolder(async (folder) => {
      await mkdir(join(folder, "photos", "Deeper.sparsebundle"), { recursive: true });
      await writeFile(join(folder, "file"), "");
      await writeFile(join(folder, "Mac.sparsebundle"), "");
      await writeFile(join(folder, "Mac.backupbundle"), "");
      assert.equal(await hasBackups(folder, folder), false);
    });
  });

  it("is false, without failing, for a folder that does not exist", async () => {
    await inFolder(async (folder) => {
      assert.equal(await hasBackups(folder, join(folder, "gone")), false);
    });
  });

  it("is false for a disk that does not answer", async () => {
    await inFolder(async (folder) => {
      await mkdir(join(folder, "Mac.sparsebundle"));
      await askDisk(folder, "never answered", () => new Promise<never>(() => {}), 10);
      assert.equal(await hasBackups(folder, folder), false);
    });
  });
});
