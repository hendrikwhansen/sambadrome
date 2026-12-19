import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { Stack } from "./harness.ts";

const stack = new Stack();

const smbConf = (names: readonly string[]): string =>
  `${renderSmbConf(emptyConfig())}\n${names
    .map(
      (name) =>
        `[${name}]\n   path = /shares/${name.toLowerCase()}\n   valid users = alice tv\n   write list = alice tv\n`,
    )
    .join("\n")}`;

const mkdir = (folder: string) => stack.smbctl("", "share-mkdir", folder);
const sh = (script: string) => stack.samba("sh", "-c", script);
const exists = async (path: string): Promise<boolean> =>
  (await stack.samba("test", "-e", path)).code === 0;

before(async () => {
  await stack.up();
  for (const folder of ["data", "other"]) {
    const made = await stack.samba(
      "install",
      "-d",
      "-o",
      "shareowner",
      "-g",
      "shareowner",
      `/shares/${folder}`,
    );
    assert.equal(made.code, 0, made.stderr);
  }
  const applied = await stack.smbctl(smbConf(["Data", "Other"]), "apply");
  assert.equal(applied.code, 0, applied.stderr);
  for (const [name, password] of [
    ["alice", "secret1"],
    ["tv", "secret2"],
  ]) {
    const added = await stack.smbctl(`${password}\n`, "user-add", name);
    assert.equal(added.code, 0, added.stderr);
  }
});
after(() => stack.destroy());

describe("smbctl share-mkdir", () => {
  it("creates a folder owned by shareowner, and reports it when it exists", async () => {
    const first = await mkdir("data1");
    assert.equal(first.code, 0, first.stderr);
    assert.equal(first.stdout.trim(), "created 1234:100 775 ok");
    const second = await mkdir("data1");
    assert.equal(second.stdout.trim(), "exists 1234:100 775 ok");
  });

  it("creates the missing folders above it", async () => {
    const result = await mkdir("a/b c/Året");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), "created 1234:100 775 ok");
    for (const path of ["a", "a/b c", "a/b c/Året"]) {
      const owner = await stack.samba("stat", "-c", "%u:%g", `/shares/${path}`);
      assert.equal(owner.stdout.trim(), "1234:100", path);
    }
  });

  it("changes nothing in an existing folder", async () => {
    await sh("mkdir -m 700 /shares/root-only && echo x > /shares/root-only/file");
    const result = await mkdir("root-only");
    assert.equal(result.stdout.trim(), "exists 0:0 700 no-access");
    const after = await sh("stat -c '%u:%g %a' /shares/root-only; cat /shares/root-only/file");
    assert.equal(after.stdout, "0:0 700\nx\n");

    await sh(
      "mkdir /shares/foreign && chown 5000:5000 /shares/foreign && chmod 777 /shares/foreign",
    );
    const foreign = await mkdir("foreign");
    assert.equal(foreign.stdout.trim(), "exists 5000:5000 777 ok");
    const unchanged = await stack.samba("stat", "-c", "%u:%g %a", "/shares/foreign");
    assert.equal(unchanged.stdout.trim(), "5000:5000 777");
  });

  it("reports no-access for a new folder below one shareowner cannot enter", async () => {
    await sh("mkdir -m 700 /shares/closed");
    const result = await mkdir("closed/new");
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), "created 1234:100 775 no-access");
  });

  const invalid: Array<[string, string]> = [
    ["empty", ""],
    ["leading slash", "/x"],
    ["trailing slash", "x/"],
    ["double slash", "a//b"],
    ["dot", "."],
    ["dot dot", ".."],
    ["leading dot dot", "../x"],
    ["inner dot dot", "a/../b"],
    ["leading space", " x"],
    ["trailing space", "x "],
    ["space after slash", "a/ b"],
    ["space before slash", "a /b"],
    ...[...'%"\\:*?<>|'].map((c): [string, string] => [`character ${c}`, `bad${c}name`]),
    ["line break", "a\nb"],
    ["too long", "x".repeat(1025)],
  ];
  for (const [label, folder] of invalid) {
    it(`refuses ${label}`, async () => {
      const result = await mkdir(folder);
      assert.equal(result.code, 2, result.stderr);
      assert.equal(result.stdout, "");
    });
  }

  it("refuses a file, a link to /etc and a folder below that link", async () => {
    await sh("touch /shares/afile && ln -s /etc /shares/etclink");
    assert.equal((await mkdir("afile")).code, 2);
    assert.equal((await mkdir("etclink")).code, 2);
    const below = await mkdir("etclink/newfolder");
    assert.equal(below.code, 2);
    assert.equal(await exists("/etc/newfolder"), false);
    assert.equal(await exists("/shares/afile/x"), false);
  });

  it("creates nothing for refused paths", async () => {
    for (const path of ["/shares/x", "/shares/newfolder", "/newfolder", "/shares/b"]) {
      assert.equal(await exists(path), false, path);
    }
  });
});

describe("smbctl share-disconnect", () => {
  it("closes the connections to one share only", async () => {
    const data1 = await stack.connect("Data", "alice%secret1");
    const data2 = await stack.connect("Data", "tv%secret2");
    const other = await stack.connect("Other", "alice%secret1");
    try {
      const result = await stack.smbctl("", "share-disconnect", "Data");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await data1.canWrite("data"), false);
      assert.equal(await data2.canWrite("data"), false);
      assert.equal(await other.canWrite("other"), true);
      const again = await stack.connect("Data", "alice%secret1");
      try {
        assert.equal(await again.canWrite("data"), true);
      } finally {
        again.close();
      }
      const tv = await stack.connect("Data", "tv%secret2");
      tv.close();
    } finally {
      data1.close();
      data2.close();
      other.close();
    }
  });

  it("works after the share has been removed from smb.conf", async () => {
    const client = await stack.connect("Data", "alice%secret1");
    try {
      const applied = await stack.smbctl(smbConf(["Other"]), "apply");
      assert.equal(applied.code, 0, applied.stderr);
      assert.equal(await client.canWrite("data"), true);
      const result = await stack.smbctl("", "share-disconnect", "Data");
      assert.equal(result.code, 0, result.stderr);
      assert.equal(await client.canWrite("data"), false);
    } finally {
      client.close();
      const restored = await stack.smbctl(smbConf(["Data", "Other"]), "apply");
      assert.equal(restored.code, 0, restored.stderr);
    }
  });

  it("gives 0 for a share nobody uses and 2 for an invalid name", async () => {
    assert.equal((await stack.smbctl("", "share-disconnect", "Unused")).code, 0);
    assert.equal((await stack.smbctl("", "share-disconnect", "a b")).code, 2);
  });
});

describe("smbctl status", () => {
  it("lists sessions and tcons, including an open connection", async () => {
    const client = await stack.connect("Data", "alice%secret1");
    try {
      const result = await stack.smbctl("", "status");
      assert.equal(result.code, 0, result.stderr);
      const status = JSON.parse(result.stdout);
      assert.ok("sessions" in status);
      assert.ok("tcons" in status);
      const names = Object.values(status.sessions as Record<string, { username: string }>).map(
        (s) => s.username,
      );
      assert.ok(names.includes("alice"), result.stdout);
    } finally {
      client.close();
    }
  });
});
