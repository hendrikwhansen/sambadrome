import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listStorages, readStorages, storageProblem } from "../../../src/samba/storages.ts";

async function withFile(
  text: string | undefined,
  run: (file: string) => void | Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-names-"));
  try {
    const file = join(dir, "names");
    if (text !== undefined) await writeFile(file, text);
    await run(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("the storages are read from the file of init-samba", async () => {
  await withFile("shares\nmedia\n", (file) => {
    assert.deepEqual(readStorages(file), [
      { name: "shares", dir: "/shares" },
      { name: "media", dir: "/storage/media" },
    ]);
  });
});

test("an empty file means that there are no storages", async () => {
  await withFile("", (file) => {
    assert.deepEqual(readStorages(file), []);
  });
});

test("a file that is missing or cannot be right is an error", async () => {
  for (const text of [undefined, "shares\n../etc\n"]) {
    await withFile(text, (file) => {
      assert.throws(() => readStorages(file), /^Error: could not read which storages there are \(/);
    });
  }
});

const share = (name: string, storage?: string) => ({
  name,
  path: "films",
  comment: "",
  browseable: true,
  readOnly: false,
  access: [],
  ...(storage === undefined ? {} : { storage }),
});

test("the storages that are gone come after those that are mounted", async () => {
  const storages = [
    { name: "shares", dir: "/shares" },
    { name: "files", dir: "/storage/files" },
  ];
  const shares = [share("A"), share("B", "music"), share("C", "media"), share("D", "media")];
  const listed = await listStorages({ storages }, { shares });
  assert.deepEqual(listed, [
    { name: "shares", folder: "/shares", state: "available", shares: ["A"] },
    { name: "files", folder: "/storage/files", state: "available", shares: [] },
    { name: "media", folder: "/storage/media", state: "not-mounted", shares: ["C", "D"] },
    { name: "music", folder: "/storage/music", state: "not-mounted", shares: ["B"] },
  ]);
  assert.deepEqual(listed.map(storageProblem), [
    undefined,
    undefined,
    "the storage 'media' is gone: nothing is mounted at /storage/media. These shares cannot be used until it is back: C, D. Mount its folder again in compose.yaml and run 'docker compose up -d'",
    "the storage 'music' is gone: nothing is mounted at /storage/music. These shares cannot be used until it is back: B. Mount its folder again in compose.yaml and run 'docker compose up -d'",
  ]);
});
