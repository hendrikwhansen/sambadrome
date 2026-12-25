import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findStorages, type Look, type Mount, parseMounts } from "../../src/storage.ts";

/** A mount of a folder on the disk 8:1, unless something else is given. */
function mount(point: string, root: string, extra: Partial<Mount> = {}): Mount {
  return { device: "8:1", root, point, type: "ext4", source: "/dev/sda1", ...extra };
}

/** Every mount point is a folder of its own, unless something else is given for it. */
const looks =
  (given: Record<string, Partial<Look>> = {}) =>
  (folder: string): Look => ({ isFolder: true, id: folder, ...given[folder] });

const find = (mounts: Mount[], given?: Record<string, Partial<Look>>) =>
  findStorages(mounts, looks(given));

describe("parseMounts", () => {
  it("reads a line with no tags and one with several", () => {
    const text = [
      "36 35 8:1 /data /shares rw,noatime - ext4 /dev/sda1 rw",
      "37 35 8:2 /media /storage/media rw shared:1 master:2 propagate_from:3 - xfs /dev/sdb1 rw",
      "",
    ].join("\n");
    assert.deepEqual(parseMounts(text), [
      { device: "8:1", root: "/data", point: "/shares", type: "ext4", source: "/dev/sda1" },
      { device: "8:2", root: "/media", point: "/storage/media", type: "xfs", source: "/dev/sdb1" },
    ]);
  });

  it("decodes the escapes", () => {
    const text = String.raw`36 35 8:1 /my\040data /storage/my\040media rw - nfs host:/a\040b rw`;
    const [found] = parseMounts(text);
    assert.equal(found?.root, "/my data");
    assert.equal(found?.point, "/storage/my media");
    assert.equal(found?.source, "host:/a b");
  });

  it("takes the last of two mounts at the same place", () => {
    const text = [
      "36 35 8:1 /first /shares rw - ext4 /dev/sda1 rw",
      "37 36 8:2 /second /shares rw - ext4 /dev/sdb1 rw",
    ].join("\n");
    assert.deepEqual(
      parseMounts(text).map(({ root }) => root),
      ["/second"],
    );
  });
});

describe("findStorages", () => {
  const container = [mount("/", "/", { device: "0:50" }), mount("/data/config", "/config")];

  it("finds the storages, with shares first and the others sorted", () => {
    const cases: [Mount[], string[]][] = [
      [[mount("/shares", "/a")], ["shares"]],
      [[mount("/storage/media", "/b")], ["media"]],
      [
        [mount("/storage/media", "/b"), mount("/storage/files", "/c"), mount("/shares", "/a")],
        ["shares", "files", "media"],
      ],
      [[mount("/shares/disk2", "/a")], ["shares"]],
      [[], []],
    ];
    for (const [mounts, names] of cases) {
      assert.deepEqual(find([...container, ...mounts]), { names, warnings: [] });
    }
  });

  it("says why a mount is left out: it cannot be read, or it is not a folder", () => {
    const mounts = [mount("/storage/broken", "/a"), mount("/storage/file", "/b")];
    const { names, warnings } = findStorages(mounts, (folder) =>
      folder === "/storage/broken" ? undefined : { isFolder: false, id: folder },
    );
    assert.deepEqual(names, []);
    assert.equal(warnings.length, 2);
    assert.match(warnings[0] ?? "", /^"\/storage\/broken" cannot be read, so it is not used/);
    assert.doesNotMatch(warnings[0] ?? "", /is not a folder/);
    assert.match(warnings[1] ?? "", /^"\/storage\/file" is not a folder, so it is not used/);
  });

  it("allows the names that Samba reserves for shares", () => {
    assert.deepEqual(find([mount("/storage/homes", "/a")]).names, ["homes"]);
  });

  it("refuses a name that cannot be used, and names the folder", () => {
    for (const point of ["/storage/bad.name", "/storage/my media", "/storage/Shares"]) {
      assert.throws(
        () => find([mount(point, "/a")]),
        (error: Error) => error.message.includes(point),
      );
    }
  });

  it("refuses two names that only differ in case", () => {
    assert.throws(
      () => find([mount("/storage/a", "/a"), mount("/storage/A", "/b")]),
      /\/storage\/a and \/storage\/A have the same name/,
    );
  });

  it("warns about what is not used", () => {
    for (const point of ["/storage", "/storage/a/b", "/storage/file.txt"]) {
      const { names, warnings } = find([mount(point, "/a")], {
        "/storage/file.txt": { isFolder: false },
      });
      assert.deepEqual(names, [], point);
      assert.equal(warnings.length, 1, point);
      assert.ok(warnings[0]?.includes(`"${point}"`), warnings[0]);
    }
  });

  it("does not warn about a mount inside a storage", () => {
    const found = find([mount("/storage/a", "/a"), mount("/storage/a/b", "/b")]);
    assert.deepEqual(found, { names: ["a"], warnings: [] });
  });

  const nfs = (point: string, source: string) =>
    mount(point, "/", { device: "0:60", type: "nfs4", source });

  it("refuses storages that have files in common, and names both", () => {
    const cases: [string, Mount[], string, string][] = [
      [
        "the same folder",
        [mount("/storage/a", "/x"), mount("/storage/b", "/x")],
        "/storage/a",
        "/storage/b",
      ],
      [
        "one inside the other",
        [mount("/storage/a", "/x"), mount("/storage/b", "/x/y")],
        "/storage/a",
        "/storage/b",
      ],
      [
        "the whole disk",
        [mount("/storage/a", "/x"), mount("/storage/b", "/")],
        "/storage/a",
        "/storage/b",
      ],
      [
        "a mount below a storage",
        [
          mount("/storage/a", "/x"),
          mount("/storage/a/inner", "/y", { device: "8:2" }),
          mount("/storage/b", "/y", { device: "8:2" }),
        ],
        "/storage/a/inner",
        "/storage/b",
      ],
      [
        "below /shares",
        [mount("/shares/disk2", "/x"), mount("/storage/media", "/x")],
        "/shares/disk2",
        "/storage/media",
      ],
      [
        "NFS",
        [nfs("/storage/a", "host:/export"), nfs("/storage/b", "host:/export")],
        "/storage/a",
        "/storage/b",
      ],
    ];
    for (const [what, mounts, first, second] of cases) {
      // The same folder has the same device and inode at both places.
      const same = { [first]: { id: "1" }, [second]: { id: "1" } };
      assert.throws(
        () => find(mounts, same),
        (error: Error) => error.message.startsWith(`${first} and ${second} have files in common`),
        what,
      );
    }
  });

  it("accepts storages that have no files in common", () => {
    const cases: [string, Mount[]][] = [
      ["siblings", [mount("/storage/a", "/media"), mount("/storage/b", "/media2")]],
      ["two disks", [mount("/storage/a", "/x"), mount("/storage/b", "/x", { device: "8:2" })]],
      ["within one storage", [mount("/storage/a", "/x"), mount("/storage/a/b", "/x/b")]],
      ["two NFS folders", [nfs("/storage/a", "host:/one"), nfs("/storage/b", "host:/two")]],
      // Some file systems show the same text for two folders that are not the same.
      ["the same text", [mount("/storage/a", "/"), mount("/storage/b", "/")]],
    ];
    for (const [what, mounts] of cases) {
      assert.doesNotThrow(() => find(mounts), what);
    }
  });
});
