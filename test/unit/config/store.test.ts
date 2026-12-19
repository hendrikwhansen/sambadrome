import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Config, emptyConfig } from "../../../src/config/schema.ts";
import { ConfigError, ConfigStore } from "../../../src/config/store.ts";

async function withDir(run: (dir: string, store: ConfigStore) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "posh-samba-"));
  try {
    await run(dir, new ConfigStore(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const sample: Config = {
  version: 1,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "Shared files",
      browseable: true,
      readOnly: false,
      access: [{ user: "alice", level: "rw" }],
    },
  ],
  users: [{ name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" }],
};

test("loadOrCreate creates the empty configuration, load does not", async () => {
  await withDir(async (dir, store) => {
    await assert.rejects(store.load(), ConfigError);
    assert.deepEqual(await readdir(dir), []);
    assert.deepEqual(await store.loadOrCreate(), emptyConfig());
    assert.deepEqual(JSON.parse(await readFile(store.file, "utf8")), emptyConfig());
  });
});

test("save then load round-trips, with indented JSON and no leftovers", async () => {
  await withDir(async (dir, store) => {
    await store.save(sample);
    assert.deepEqual(await store.load(), sample);
    const text = await readFile(store.file, "utf8");
    assert.ok(text.endsWith("}\n"));
    assert.ok(text.includes('\n  "version": 1'));
    assert.deepEqual(await readdir(dir), ["config.json"]);
  });
});

const badBadPath = JSON.stringify({ ...sample, shares: [{ ...sample.shares[0], path: "/a" }] });

for (const content of ["{", "", "[]", "null", '{"version":2}', badBadPath]) {
  test(`an unusable file is reported and left unchanged: ${content.slice(0, 20)}`, async () => {
    await withDir(async (_dir, store) => {
      await writeFile(store.file, content);
      for (const call of [() => store.load(), () => store.loadOrCreate()]) {
        await assert.rejects(call(), (error: unknown) => {
          assert.ok(error instanceof ConfigError);
          assert.ok(error.message.includes(store.file));
          if (content === '{"version":2}')
            assert.match(error.message, /newer version of posh-samba/);
          if (content === badBadPath) assert.match(error.message, /shares\[0\]\.path/);
          return true;
        });
        assert.equal(await readFile(store.file, "utf8"), content);
      }
    });
  });
}

test("save with an invalid configuration rejects and keeps the old file", async () => {
  await withDir(async (_dir, store) => {
    await store.save(sample);
    const before = await readFile(store.file, "utf8");
    const invalid = { ...sample, users: [] };
    await assert.rejects(store.save(invalid), ConfigError);
    assert.equal(await readFile(store.file, "utf8"), before);
  });
});

test("save into a missing folder rejects with ConfigError", async () => {
  await withDir(async (dir) => {
    const store = new ConfigStore(join(dir, "missing"));
    await assert.rejects(store.save(emptyConfig()), ConfigError);
  });
});

test("a new file has mode 0640", { skip: process.platform === "win32" }, async () => {
  await withDir(async (dir, store) => {
    await mkdir(dir, { recursive: true });
    await store.save(emptyConfig());
    assert.equal((await stat(store.file)).mode & 0o777, 0o640);
  });
});
