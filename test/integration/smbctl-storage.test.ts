import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { Stack } from "./harness.ts";

/** smbctl with the storages shares, files and media. */
const stack = new Stack("compose.storage.yaml");

const STORAGES = ["shares", "files", "media"] as const;
const folderOf = (storage: string): string =>
  storage === "shares" ? "/shares" : `/storage/${storage}`;

const smbConf = (...paths: string[]): string =>
  `${renderSmbConf(emptyConfig())}${paths
    .map((path, index) => `\n[s${index}]\n   path = ${path}\n   valid users = shareowner\n`)
    .join("")}`;

const run = (...args: string[]) => stack.smbctl("", ...args);
const apply = (...paths: string[]) => stack.smbctl(smbConf(...paths), "apply");

async function sh(script: string): Promise<string> {
  const result = await stack.samba("sh", "-c", script);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

/** Every file and folder in the storages, also the one that is not mounted. */
const listing = () => sh("find /shares /storage | sort");

const installed = () => sh("cat /etc/samba/smb.conf");

async function succeeds(...args: string[]): Promise<string> {
  const result = await run(...args);
  assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/** Expects exit code 2 and that nothing in the storages changes. */
async function refuses(args: readonly string[]): Promise<void> {
  const unchanged = await listing();
  const result = await run(...args);
  assert.equal(result.code, 2, `${args.join(" ")}: ${result.stderr}`);
  assert.equal(result.stdout, "", args.join(" "));
  assert.equal(await listing(), unchanged, args.join(" "));
}

before(() => stack.up());
after(() => stack.destroy());

describe("smbctl in several storages", () => {
  it("creates, sets aside and deletes folders in the storage that is named", async () => {
    for (const storage of STORAGES) {
      const made = await succeeds("share-mkdir", storage, "same/deep dir");
      assert.equal(made, "created 1234:100 775 ok", storage);
      await sh(`touch '${folderOf(storage)}/same/deep dir/file'`);
    }
    const applied = await apply("/storage/media/same", "/shares/same");
    assert.equal(applied.code, 0, applied.stderr);

    await refuses(["share-setaside", "media", "same"]);
    await refuses(["share-setaside", "shares", "same/deep dir"]);
    const path = await succeeds("share-setaside", "files", "same/deep dir");
    assert.match(path, /^same\/\.sambadrome-deleting-[A-Za-z0-9]{6}$/);

    // The same path in another storage is not there, so there is nothing to delete.
    assert.equal(await succeeds("share-purge", "media", path), "");
    await sh(`test -f '/storage/files/${path}/file'`);
    await succeeds("share-purge", "files", path);
    assert.equal(await sh("ls -A /storage/files/same"), "");
    await sh("test -f '/storage/media/same/deep dir/file'");
    await sh("test -f '/shares/same/deep dir/file'");
  });

  describe("refuses", () => {
    before(async () => {
      assert.equal((await apply()).code, 0);
      await sh(`
        mkdir /storage/typo /storage/media/Real
        ln -s /storage/media /storage/files/tomedia
        ln -s /storage/media/Real /storage/files/link
      `);
    });

    const cases: [string, string][] = [
      ["typo", "x"],
      ["..", "x"],
      ["Media", "x"],
      ["/storage/media", "x"],
      ["media/..", "x"],
      ["-e", "x"],
      ["", "x"],
      ["media", "../files/x"],
      ["files", "tomedia/new"],
      ["files", "link"],
    ];
    for (const [storage, folder] of cases) {
      it(`the folder ${JSON.stringify(folder)} in ${JSON.stringify(storage)}`, async () => {
        await refuses(["share-mkdir", storage, folder]);
        await refuses(["share-setaside", storage, folder]);
        // With the name of a folder that was set aside, so that share-purge gets past that check.
        await refuses(["share-purge", storage, `${folder}/.sambadrome-deleting-abc123`]);
      });
    }

    for (const path of [
      "/storage/typo/x",
      "/storage/media",
      "/storage/media/",
      "/storage/media/../files/x",
      "/storage/shares/x",
      "/storage/Media/x",
      "/storage/files/tomedia/x",
      "/storage/files/link",
      "/storage/files/../../shares/x",
      "/storage//x",
      "/data/config",
    ]) {
      it(`apply with the path ${path}`, async () => {
        const unchanged = await installed();
        const result = await apply(path);
        assert.equal(result.code, 2, result.stderr);
        assert.equal(await installed(), unchanged);
      });
    }
  });

  it("protects a folder that a share in another storage reaches through a link", async () => {
    await sh("mkdir -p /storage/files/late /storage/media/Real");
    const applied = await apply("/storage/files/late");
    assert.equal(applied.code, 0, applied.stderr);
    await sh("rmdir /storage/files/late && ln -s /storage/media/Real /storage/files/late");
    await refuses(["share-setaside", "media", "Real"]);
  });

  it("creates no folder that would not be on a mount", async () => {
    stack.set({ TEST_SHARES: "/shares/disk 2" });
    await stack.up();
    await refuses(["share-mkdir", "shares", "x"]);
    await refuses(["share-mkdir", "shares", "disk 22/x"]);
    assert.equal(await succeeds("share-mkdir", "shares", "disk 2/x"), "created 1234:100 775 ok");
  });
});
