import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeText, shareTable, storageTable, userTable } from "../../../src/cli/output.ts";
import { type Config, emptyConfig } from "../../../src/config/schema.ts";
import type { Notice } from "../../../src/samba/notices.ts";

const config: Config = {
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
    { name: "Media", path: "media/tv", comment: "", browseable: false, readOnly: true, access: [] },
    {
      name: "Mac",
      path: "mac",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [],
      timeMachineGB: 500,
    },
    {
      name: "Old",
      path: "old",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [],
      timeMachine: true,
    },
  ],
  users: [
    { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" },
    { name: "tv", enabled: false, createdAt: "2026-12-18T11:00:00Z" },
  ],
};

test("the tables of an empty configuration are only headings", () => {
  assert.equal(userTable(emptyConfig()), "NAME  STATE  CREATED  SHARES");
  assert.equal(
    shareTable(emptyConfig()),
    "NAME  STORAGE  FOLDER  VISIBLE  READ-ONLY  TIME MACHINE  ACCESS  COMMENT",
  );
});

test("user list shows state and access", () => {
  assert.equal(
    userTable(config),
    [
      "NAME   STATE     CREATED               SHARES",
      "alice  enabled   2026-12-18T10:00:00Z  Data:rw",
      "tv     disabled  2026-12-18T11:00:00Z  Data:r",
    ].join("\n"),
  );
});

test("share list shows folder, switches, access and comment", () => {
  assert.equal(
    shareTable(config),
    [
      "NAME   STORAGE  FOLDER    VISIBLE  READ-ONLY  TIME MACHINE  ACCESS         COMMENT",
      "Data   shares   data      yes      no         -             alice:rw tv:r  Files",
      "Media  shares   media/tv  no       yes        -             -              -",
      "Mac    shares   mac       yes      no         500 GB        -              -",
      "Old    shares   old       yes      no         no limit      -              -",
    ].join("\n"),
  );
});

const owner = { uid: 1000, gid: 1000 };
const folderNotice = (
  path: string,
  folder: { uid: number; gid: number; mode: string; usable: boolean },
): Notice => ({
  level: "warning",
  code: "folder-not-owned",
  path,
  folder: { created: false, ...folder },
  owner,
});

test("a folder with another owner gets a chown command", () => {
  const text = noticeText(folderNotice("data", { uid: 0, gid: 0, mode: "755", usable: false }));
  assert.match(text, /owned by 0:0 with mode 755, not by 1000:1000 \(PUID:PGID\)/);
  assert.match(text, /mounted at \/shares/);
  assert.ok(text.endsWith("sudo chown -R 1000:1000 './data'"));
});

test("a folder with the right owner and mode 555 gets a chmod command", () => {
  const text = noticeText(
    folderNotice("data", { uid: 1000, gid: 1000, mode: "555", usable: false }),
  );
  assert.ok(text.endsWith("sudo chmod -R u+rwX './data'"));
});

test("a folder with the right owner and mode 775 points at a folder above it", () => {
  const text = noticeText(
    folderNotice("data", { uid: 1000, gid: 1000, mode: "775", usable: false }),
  );
  assert.match(text, /a folder above it/);
  assert.ok(!text.includes("sudo"));
});

test("a quote in the folder name is quoted for the shell", () => {
  const text = noticeText(folderNotice("it's", { uid: 0, gid: 0, mode: "755", usable: false }));
  assert.ok(text.endsWith(`sudo chown -R 1000:1000 './it'\\''s'`));
});

test("a folder that starts with - is written with ./ in both commands", () => {
  const other = noticeText(folderNotice("-rf", { uid: 0, gid: 0, mode: "755", usable: false }));
  assert.ok(other.endsWith("sudo chown -R 1000:1000 './-rf'"));
  const mode = noticeText(
    folderNotice("-rf", { uid: 1000, gid: 1000, mode: "555", usable: false }),
  );
  assert.ok(mode.endsWith("sudo chmod -R u+rwX './-rf'"));
});

test("the other notices have a text", () => {
  assert.match(noticeText({ level: "warning", code: "short-password" }), /fewer than 8/);
  assert.match(
    noticeText({ level: "warning", code: "disconnect-failed", target: "user", name: "alice" }),
    /connected as 'alice'/,
  );
  assert.match(
    noticeText({ level: "warning", code: "disconnect-failed", target: "share", name: "Data" }),
    /connected to 'Data'/,
  );
  assert.match(
    noticeText({ level: "note", code: "access-after-reconnect", share: "Data" }),
    /'Data' can write when they have reconnected/,
  );
  assert.match(
    noticeText({ level: "note", code: "limit-after-reconnect", share: "Mac" }),
    /connected to 'Mac' see the new size when they have reconnected/,
  );
  assert.equal(
    noticeText({ level: "note", code: "time-machine-after-reconnect", share: "Data" }),
    "clients that are already connected to 'Data' can use it for Time Machine when they have reconnected",
  );
  assert.equal(
    noticeText({ level: "note", code: "time-machine-needs-writer", share: "Data" }),
    "nobody has read/write access to 'Data', and a Mac needs a user with it to back up",
  );
  assert.equal(
    noticeText({
      level: "warning",
      code: "limit-over-space",
      share: "Mac",
      limitGB: 500,
      roomGB: 300,
    }),
    "the limit of 'Mac' is 500 GB, but the disk only has room for 300 GB of backups, counting the free space and the backups that are there already. The Mac is told that there is more room than there is, and the disk can become full. Choose a lower limit or make room on the disk",
  );
  assert.equal(
    noticeText({ level: "warning", code: "other-files", share: "Mac" }),
    "the folder of 'Mac' already has other files than backups. They do not count towards the limit, so the share can use more space than the limit says",
  );
  assert.equal(
    noticeText({ level: "warning", code: "apply-warning", text: "something from smbctl" }),
    "something from smbctl",
  );
});

test("a folder in another storage is fixed in the folder of that storage", () => {
  const notice = folderNotice("data", { uid: 0, gid: 0, mode: "755", usable: false });
  const text = noticeText({ ...notice, storage: "media" } as Notice);
  assert.match(text, /the folder \/storage\/media\/data is owned by 0:0/);
  assert.match(text, /mounted at \/storage\/media/);
  assert.ok(text.endsWith("sudo chown -R 1000:1000 './data'"));
});

test("share list marks a storage that is not mounted", () => {
  const [first] = config.shares;
  assert.ok(first);
  const shares = [{ ...first, storage: "media" }];
  const state = { name: "media", folder: "/storage/media", shares: ["Data"] };
  const text = shareTable({ ...config, shares }, [{ ...state, state: "not-mounted" }]);
  assert.match(text, /\nData {2}media \(not mounted\) {2}data /);
  const empty = shareTable({ ...config, shares }, [{ ...state, state: "empty" }]);
  assert.match(empty, /\nData {2}media \(disk not mounted\?\) {2}data /);
});

test("storage list shows folder, free space, number of shares and state", () => {
  const available = { state: "available" } as const;
  assert.equal(
    storageTable([
      { name: "shares", folder: "/shares", ...available, shares: ["A", "B"], free: 3.4e9 },
      { name: "files", folder: "/storage/files", ...available, shares: [], free: undefined },
      { name: "films", folder: "/storage/films", state: "empty", shares: ["D"], free: 5e9 },
      {
        name: "media",
        folder: "/storage/media",
        state: "not-mounted",
        shares: ["C"],
        free: undefined,
      },
    ]),
    [
      "NAME    FOLDER          FREE     SHARES  STATE",
      "shares  /shares         3.4 GB   2       available",
      "files   /storage/files  unknown  0       available",
      "films   /storage/films  -        1       disk not mounted?",
      "media   /storage/media  -        1       not mounted",
    ].join("\n"),
  );
});
