import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Admin, AdminStore } from "../../../src/auth/admin-store.ts";
import { FileLock } from "../../../src/config/lock.ts";
import { ConfigError } from "../../../src/config/store.ts";
import { ServiceError } from "../../../src/errors.ts";

const PASSWORD = "correct horse battery";

async function withStore(run: (dir: string, store: AdminStore) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "posh-samba-"));
  try {
    await run(dir, new AdminStore(dir, new FileLock(dir)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const conflict = (error: unknown) => error instanceof ServiceError && error.code === "conflict";

test("load gives undefined without a file; create writes it and refuses a second", async () => {
  await withStore(async (dir, store) => {
    assert.equal(await store.load(), undefined);
    const admin = await store.create(PASSWORD);
    assert.deepEqual(await store.load(), admin);
    const text = await readFile(store.file, "utf8");
    assert.ok(!text.includes(PASSWORD));
    await assert.rejects(store.create(PASSWORD), conflict);
    assert.deepEqual(
      (await readdir(dir)).filter((name) => name !== "config.lock"),
      ["admin.json"],
    );
    if (process.platform !== "win32") assert.equal((await stat(store.file)).mode & 0o777, 0o600);
  });
});

test("changePassword gives a new sessionId and hash, and refuses an outdated current", async () => {
  await withStore(async (_dir, store) => {
    const first = await store.create(PASSWORD);
    const second = await store.changePassword(first, "another long password");
    assert.notEqual(second.sessionId, first.sessionId);
    assert.notEqual(second.passwordHash, first.passwordHash);
    await assert.rejects(store.changePassword(first, "yet another password"), conflict);
    assert.equal(await store.remove(), true);
    await assert.rejects(store.changePassword(second, "yet another password"), conflict);
    assert.equal(await store.remove(), false);
  });
});

const hash = `scrypt$32768$8$3$${"a".repeat(22)}$${"b".repeat(43)}`;
const valid: Admin = {
  version: 1,
  passwordHash: hash,
  sessionId: "0b0e3c0e-8f8e-4a57-9d6f-2f6a1d2f9c11",
};
const damaged: [string, string][] = [
  ["empty", ""],
  ["broken JSON", "{"],
  ["null", "null"],
  ["no fields", "{}"],
  ["version 2", JSON.stringify({ ...valid, version: 2 })],
  ["an unknown field", JSON.stringify({ ...valid, extra: 1 })],
  [
    "a cost that is not a power of two",
    JSON.stringify({ ...valid, passwordHash: hash.replace("32768", "32769") }),
  ],
  ["a zero parallelism", JSON.stringify({ ...valid, passwordHash: hash.replace("$3$", "$0$") })],
  [
    "an unquoted hash",
    `{"version": 1, "passwordHash": ${hash}, "sessionId": "${valid.sessionId}"}`,
  ],
  ["a huge cost", JSON.stringify({ ...valid, passwordHash: hash.replace("32768", "99999999") })],
];

for (const [name, content] of damaged) {
  test(`a damaged file (${name}) is an error and stays as it is`, async () => {
    await withStore(async (dir, store) => {
      await writeFile(store.file, content);
      const refused = (error: unknown) =>
        error instanceof ConfigError &&
        !error.message.includes("aaaaaaaa") &&
        !error.message.includes("scrypt$");
      await assert.rejects(store.load(), refused);
      await assert.rejects(store.create(PASSWORD), refused);
      await assert.rejects(store.changePassword({ ...valid }, PASSWORD), refused);
      assert.equal(await readFile(store.file, "utf8"), content);
      assert.deepEqual(
        (await readdir(dir)).filter((n) => n !== "config.lock"),
        ["admin.json"],
      );
      assert.equal(await store.remove(), true);
    });
  });
}

test("a file that cannot be read is an error and is not treated as missing", async () => {
  await withStore(async (dir, store) => {
    await mkdir(store.file);
    const refused = (error: unknown) => error instanceof ConfigError;
    await assert.rejects(store.load(), refused);
    await assert.rejects(store.create(PASSWORD), refused);
    await assert.rejects(store.changePassword({ ...valid }, PASSWORD), refused);
    assert.ok((await stat(store.file)).isDirectory());
    assert.deepEqual(
      (await readdir(dir)).filter((n) => n !== "config.lock"),
      ["admin.json"],
    );
  });
});

test("two create at the same time: one succeeds, one is refused", async () => {
  await withStore(async (_dir, store) => {
    const results = await Promise.allSettled([store.create(PASSWORD), store.create(PASSWORD)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const rejected = results.find((r) => r.status === "rejected");
    assert.ok(rejected && conflict(rejected.reason));
  });
});
