import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Config, emptyConfig, type Share } from "../../../src/config/schema.ts";
import { renderSmbConf } from "../../../src/samba/smb-conf.ts";

const root = join(import.meta.dirname, "..", "..", "..");

function share(overrides: Partial<Share> & { name: string }): Share {
  return {
    path: overrides.name.toLowerCase(),
    comment: "",
    browseable: true,
    readOnly: false,
    access: [],
    ...overrides,
  };
}

function configWith(...shares: Share[]): Config {
  return { ...emptyConfig(), shares };
}

function validUsersLines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim().startsWith("valid users"));
}

test("an empty configuration renders the smb.conf shipped in the image", () => {
  const shipped = readFileSync(join(root, "rootfs/etc/samba/smb.conf"), "utf8");
  assert.equal(renderSmbConf(emptyConfig()), shipped);
});

test("the example from VISION.md renders exactly", () => {
  const text = renderSmbConf(
    configWith(
      share({
        name: "Data",
        path: "data",
        comment: "Shared files",
        access: [
          { user: "alice", level: "rw" },
          { user: "tv", level: "r" },
        ],
      }),
    ),
  );
  const expected = `${renderSmbConf(emptyConfig())}
[Data]
   path = /shares/data
   comment = Shared files
   browseable = yes
   read only = yes
   valid users = alice tv
   write list = alice
`;
  assert.equal(text, expected);
});

test("a LAN address adds two lines last in [global] and nothing else", () => {
  const config = configWith(share({ name: "Data", access: [{ user: "alice", level: "rw" }] }));
  const plain = renderSmbConf(config);
  const bound = renderSmbConf(config, { lanAddress: "192.168.1.10" });
  const lastGlobalLine = "   fruit:veto_appledouble = no\n";
  assert.equal(
    bound,
    plain.replace(
      lastGlobalLine,
      `${lastGlobalLine}   interfaces = 192.168.1.10\n   bind interfaces only = yes\n`,
    ),
  );
  assert.ok(bound.includes("bind interfaces only = yes\n\n[Data]"));
});

test("a share without access is closed to everyone", () => {
  const text = renderSmbConf(configWith(share({ name: "Empty" })));
  assert.ok(text.includes("   valid users = shareowner\n"));
  assert.ok(!text.includes("write list"));
});

test("a read-only share lists writers in valid users but has no write list", () => {
  const text = renderSmbConf(
    configWith(share({ name: "Ro", readOnly: true, access: [{ user: "alice", level: "rw" }] })),
  );
  assert.ok(text.includes("   valid users = alice\n"));
  assert.ok(!text.includes("write list"));
});

test("a hidden share has browseable = no and an empty comment is left out", () => {
  const text = renderSmbConf(configWith(share({ name: "Hidden", browseable: false })));
  assert.ok(text.includes("   browseable = no\n"));
  assert.ok(!text.includes("comment"));
});

test("shares keep their order and the output ends with one line break", () => {
  const text = renderSmbConf(
    configWith(
      share({ name: "Zed", access: [{ user: "alice", level: "r" }] }),
      share({ name: "Abc" }),
    ),
  );
  assert.ok(text.indexOf("[Zed]") < text.indexOf("[Abc]"));
  assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"));
});

test("every share has exactly one non-empty valid users line", () => {
  const text = renderSmbConf(
    configWith(
      share({ name: "One" }),
      share({ name: "Two", readOnly: true, access: [{ user: "alice", level: "rw" }] }),
      share({ name: "Three", access: [{ user: "tv", level: "r" }] }),
    ),
  );
  const lines = validUsersLines(text);
  assert.equal(lines.length, 3);
  for (const line of lines) assert.notEqual(line.split("=")[1]?.trim(), "");
});

test("a Time Machine share ends with the two lines for it, with the limit in bytes", () => {
  const access: Share["access"] = [{ user: "alice", level: "rw" }];
  const text = renderSmbConf(configWith(share({ name: "Mac", access, timeMachineGB: 500 })));
  const expected = `${renderSmbConf(emptyConfig())}
[Mac]
   path = /shares/mac
   browseable = yes
   read only = yes
   valid users = alice
   write list = alice
   fruit:time machine = yes
   fruit:time machine max size = 500000000000
`;
  assert.equal(text, expected);
});

test("the smallest and the largest limit are written in full", () => {
  for (const [timeMachineGB, bytes] of [
    [1, "1000000000"],
    [1_000_000, "1000000000000000"],
  ] as const) {
    const text = renderSmbConf(configWith(share({ name: "Mac", timeMachineGB })));
    assert.ok(text.endsWith(`   fruit:time machine max size = ${bytes}\n`), text);
  }
});

test("an ordinary share has no setting for Macs", () => {
  const text = renderSmbConf(configWith(share({ name: "Data" })));
  assert.ok(!text.slice(text.indexOf("[Data]")).includes("fruit"));
});

test("a share gets the path of its storage, and is left out when the storage is gone", () => {
  const config = configWith(
    share({ name: "A", path: "films" }),
    share({ name: "B", path: "films", storage: "shares" }),
    share({ name: "C", path: "films", storage: "media" }),
  );
  const paths = (storages?: string[]) =>
    renderSmbConf(config, storages === undefined ? {} : { storages })
      .split("\n")
      .filter((line) => line.startsWith("[") || line.startsWith("   path = "))
      .map((line) => line.trim());
  assert.deepEqual(paths(["shares", "media"]), [
    "[global]",
    "[A]",
    "path = /shares/films",
    "[B]",
    "path = /shares/films",
    "[C]",
    "path = /storage/media/films",
  ]);
  assert.deepEqual(paths(["media"]), ["[global]", "[C]", "path = /storage/media/films"]);
  assert.deepEqual(paths(), [
    "[global]",
    "[A]",
    "path = /shares/films",
    "[B]",
    "path = /shares/films",
  ]);
  assert.equal(renderSmbConf(config, { storages: [] }), renderSmbConf(emptyConfig()));
});

test("a Time Machine share without a limit has no line for one", () => {
  const text = renderSmbConf(configWith(share({ name: "Mac", timeMachine: true })));
  assert.ok(text.endsWith("   valid users = shareowner\n   fruit:time machine = yes\n"), text);
  assert.doesNotMatch(text, /max size/);
});
