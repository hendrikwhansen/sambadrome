import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ServiceError } from "../../../src/errors.ts";
import {
  chooseStorage,
  freeSpaceIn,
  listStorages,
  readStorages,
  storageProblem,
  storageProblems,
} from "../../../src/samba/storages.ts";
import { NO_STORAGE } from "../../../src/storage.ts";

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

const at = (...names: string[]) => names.map((name) => ({ name, dir: `/${name}` }));

const refusal = (code: string, message: RegExp) => (error: unknown) =>
  error instanceof ServiceError && error.code === code && message.test(error.message);

test("a new share gets the only storage, and one must be named when there are several", () => {
  assert.throws(
    () => chooseStorage([], undefined),
    (error) => error instanceof ServiceError && error.message === NO_STORAGE,
  );
  assert.equal(chooseStorage(at("media"), undefined), "media");
  assert.equal(chooseStorage(at("media"), ""), "media");
  assert.equal(chooseStorage(at("shares", "media"), "MEDIA"), "media");
  for (const typed of [undefined, ""]) {
    assert.throws(
      () => chooseStorage(at("shares", "media"), typed),
      refusal("invalid", /several storages.*: shares, media$/),
    );
  }
  for (const storages of [at("shares", "media"), at("shares")]) {
    assert.throws(
      () => chooseStorage(storages, "nothing"),
      refusal("invalid", /no such storage\. It must be one of these: shares/),
    );
  }
});

test("the free space is asked of the folder on the disk of the storage", async () => {
  // A dir of its own for each case: what is asked of a disk is shared by the whole process.
  const free = async (name: string, ...below: string[]) => {
    const dir = join("/free", name);
    const points = below.map((point) => (point === "." ? dir : join(dir, point)));
    const asked: string[] = [];
    const bytes = await freeSpaceIn(
      {
        storages: [{ name, dir }],
        mountPoints: async () => points,
        freeBytes: async (folder) => {
          asked.push(folder);
          return 5;
        },
      },
      name,
    );
    return { bytes, asked: asked.map((folder) => folder.slice(dir.length)) };
  };
  const one = join("x", "disk2").slice(1);
  assert.deepEqual(await free("mounted", "."), { bytes: 5, asked: [""] });
  assert.deepEqual(await free("both", ".", "disk2"), { bytes: 5, asked: [""] });
  assert.deepEqual(await free("one-below", "disk2"), { bytes: 5, asked: [one] });
  assert.deepEqual(await free("two-below", "disk2", "disk3"), { bytes: undefined, asked: [] });
});

test("the free space of a storage that is gone, or cannot be read, is not known", async () => {
  const ctx = {
    storages: at("shares"),
    mountPoints: async () => [],
    freeBytes: () => Promise.reject(new Error("broken")),
  };
  assert.equal(await freeSpaceIn(ctx, "shares"), undefined);
  assert.equal(await freeSpaceIn(ctx, "media"), undefined);
});

test("what is wrong with the storages also says when none is mounted", async () => {
  const shares = [share("A", "media")];
  const problems = async (storages: { name: string; dir: string }[], list = shares) =>
    storageProblems(await listStorages({ storages }, { shares: list }));
  assert.deepEqual(await problems(at("media")), []);
  assert.deepEqual(await problems([], []), [NO_STORAGE]);
  const [none, gone, ...rest] = await problems([]);
  assert.equal(none, NO_STORAGE);
  assert.match(gone ?? "", /^the storage 'media' is gone/);
  assert.deepEqual(rest, []);
  assert.equal((await problems(at("shares"))).length, 1);
});
