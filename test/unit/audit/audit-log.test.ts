import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { AuditLog, type NewAuditEntry } from "../../../src/audit/audit-log.ts";
import { FileLock } from "../../../src/config/lock.ts";

const run = promisify(execFile);
const writerPath = join(import.meta.dirname, "writer.ts");

async function withDir(action: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-audit-"));
  try {
    await action(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function logIn(dir: string, maxBytes = 10 * 1024 * 1024, timeout = 10_000): AuditLog {
  return new AuditLog({ dir, lock: new FileLock(dir, timeout, "audit"), maxBytes });
}

function entry(target: string, extra: Partial<NewAuditEntry> = {}): NewAuditEntry {
  return {
    actor: "admin",
    source: "web",
    address: "192.168.1.50",
    action: "access.grant",
    target,
    level: "rw",
    result: "ok",
    ...extra,
  };
}

async function lines(file: string): Promise<string[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line !== "");
}

test("an append writes one line with the keys in order", async () => {
  await withDir(async (dir) => {
    await logIn(dir).append(entry("Data/alice"));
    const text = await readFile(join(dir, "audit.log"), "utf8");
    assert.ok(text.endsWith("\n"));
    const parsed = JSON.parse(text);
    assert.match(parsed.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.deepEqual(Object.keys(parsed), [
      "time",
      "actor",
      "source",
      "address",
      "action",
      "target",
      "level",
      "result",
    ]);
    const { time: _time, ...rest } = parsed;
    assert.deepEqual(rest, {
      actor: "admin",
      source: "web",
      address: "192.168.1.50",
      action: "access.grant",
      target: "Data/alice",
      level: "rw",
      result: "ok",
    });
    if (process.platform !== "win32") {
      assert.equal((await stat(join(dir, "audit.log"))).mode & 0o777, 0o640);
    }
  });
});

test("a failed entry ends with error and original in that order", async () => {
  await withDir(async (dir) => {
    await logIn(dir).append(entry("Data/a", { result: "failed", error: "plain", original: "raw" }));
    const parsed = JSON.parse(await readFile(join(dir, "audit.log"), "utf8"));
    assert.deepEqual(Object.keys(parsed).slice(-3), ["result", "error", "original"]);
    assert.equal(parsed.error, "plain");
    assert.equal(parsed.original, "raw");
  });
});

test("the file is rotated before an append that would pass the limit", async () => {
  await withDir(async (dir) => {
    const log = logIn(dir, 400);
    const e = (n: number) => entry(`Data/user${n}`);
    await log.append(e(1));
    await log.append(e(2));
    await log.append(e(3));
    assert.deepEqual(
      (await lines(log.rotated)).map((l) => JSON.parse(l).target),
      ["Data/user1", "Data/user2"],
    );
    assert.deepEqual(
      (await lines(log.file)).map((l) => JSON.parse(l).target),
      ["Data/user3"],
    );
    for (let n = 4; n <= 10; n++) await log.append(e(n));
    const old = (await lines(log.rotated)).map((l) => JSON.parse(l).target);
    assert.ok(!old.includes("Data/user1") && !old.includes("Data/user2"));
    assert.ok((await stat(log.rotated)).size <= 400);
    assert.ok((await stat(log.file)).size <= 400);
  });
});

test("an entry larger than the limit is written to an empty file", async () => {
  await withDir(async (dir) => {
    const log = logIn(dir, 400);
    await log.append(entry("Data/a"));
    await log.append(entry("Data/b", { error: "x".repeat(600), result: "failed" }));
    assert.equal((await lines(log.file)).length, 1);
    assert.ok((await stat(log.file)).size > 400);
    assert.equal((await lines(log.rotated)).length, 1);
  });
});

test("read returns both files newest first and skips unusable lines", async () => {
  await withDir(async (dir) => {
    const log = logIn(dir);
    assert.deepEqual(await log.read(), []);
    const line = (target: string, action = "share.add") =>
      JSON.stringify({ time: "t", actor: "cli", source: "cli", action, target, result: "ok" });
    await writeFile(log.rotated, `${line("a")}\n${line("b")}\n`);
    await writeFile(
      log.file,
      `${line("c")}\nnot json\n\n${line("x", "nope")}\n{"time":1}\n${line("d")}\n`,
    );
    assert.deepEqual(
      (await log.read()).map((e) => e.target),
      ["d", "c", "b", "a"],
    );
  });
});

async function twoWriters(dir: string, maxBytes: number): Promise<void> {
  const start = (name: string) =>
    run(process.execPath, [writerPath, dir, name, "200", String(maxBytes)]);
  await Promise.all([start("a"), start("b")]);
}

function checkOrder(targets: string[]): void {
  for (const name of ["a", "b"]) {
    const own = targets.filter((t) => t.startsWith(`${name}-`)).map((t) => Number(t.slice(2)));
    assert.deepEqual(
      own,
      [...own].sort((x, y) => x - y),
    );
  }
}

test("two processes at once give whole lines", async () => {
  await withDir(async (dir) => {
    await twoWriters(dir, 10 * 1024 * 1024);
    const all = await lines(join(dir, "audit.log"));
    assert.equal(all.length, 400);
    const targets = all.map((l) => JSON.parse(l).target as string);
    assert.deepEqual(
      [...targets].sort(),
      [...["a", "b"].flatMap((n) => Array.from({ length: 200 }, (_, i) => `${n}-${i}`))].sort(),
    );
    checkOrder(targets);
  });
});

test("two processes at once with one rotation lose no line", async () => {
  await withDir(async (dir) => {
    await twoWriters(dir, 30000);
    const rotated = join(dir, "audit.log.1");
    assert.ok((await stat(rotated)).isFile());
    const all = [...(await lines(rotated)), ...(await lines(join(dir, "audit.log")))];
    assert.equal(all.length, 400);
    const targets = all.map((l) => JSON.parse(l).target as string);
    assert.deepEqual(
      [...targets].sort(),
      [...["a", "b"].flatMap((n) => Array.from({ length: 200 }, (_, i) => `${n}-${i}`))].sort(),
    );
    checkOrder(targets);
    assert.ok((await stat(rotated)).size <= 30000);
    assert.ok((await stat(join(dir, "audit.log"))).size <= 30000);
  });
});

test("two processes at once with many rotations keep whole lines without gaps", async () => {
  await withDir(async (dir) => {
    await twoWriters(dir, 4000);
    const all = [
      ...(await lines(join(dir, "audit.log.1"))),
      ...(await lines(join(dir, "audit.log"))),
    ];
    const targets = all.map((l) => JSON.parse(l).target as string);
    for (const name of ["a", "b"]) {
      const own = targets.filter((t) => t.startsWith(`${name}-`)).map((t) => Number(t.slice(2)));
      for (let i = 1; i < own.length; i++) assert.equal(own[i], (own[i - 1] as number) + 1);
    }
    assert.ok((await stat(join(dir, "audit.log.1"))).size <= 4000);
    assert.ok((await stat(join(dir, "audit.log"))).size <= 4000);
  });
});

test("an entry after a cut line stays on its own line", async () => {
  await withDir(async (dir) => {
    const log = logIn(dir);
    await log.append(entry("Data/a"));
    await appendFile(log.file, '{"time":"t","act');
    await log.append(entry("Data/b"));
    assert.deepEqual(
      (await log.read()).map((e) => e.target),
      ["Data/b", "Data/a"],
    );
  });
});

test("a lock timeout rejects append and read", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "audit.lock"), String(process.pid));
    const log = logIn(dir, 1000, 300);
    await assert.rejects(log.append(entry("Data/a")), {
      message: "the audit log is locked by another process",
    });
    await assert.rejects(log.read(), { message: "the audit log is locked by another process" });
  });
});

test("a folder in place of the file makes append reject and is never rotated", async () => {
  await withDir(async (dir) => {
    await mkdir(join(dir, "audit.log"));
    await assert.rejects(logIn(dir, 400).append(entry("Data/a")));
    assert.ok((await stat(join(dir, "audit.log"))).isDirectory());
    await assert.rejects(stat(join(dir, "audit.log.1")), { code: "ENOENT" });
  });
});

test("the newline that ends a cut line counts in the size check", async () => {
  await withDir(async (dir) => {
    const probe = logIn(join(dir));
    await probe.append(entry("Data/a"));
    const lineBytes = (await stat(probe.file)).size;
    await rm(probe.file);
    const cut = '{"time":"2026-12-20T10:00:00.000Z","actor":"adm';
    // The entry fits exactly if the cut line is not ended, but not with the newline that ends it.
    const log = logIn(dir, Buffer.byteLength(cut) + lineBytes);
    await writeFile(log.file, cut);
    await log.append(entry("Data/a"));
    assert.equal((await lines(log.rotated)).length, 1);
    assert.equal((await lines(log.file)).length, 1);
    assert.ok((await stat(log.file)).size <= Buffer.byteLength(cut) + lineBytes);
  });
});

test("what happened to the files is kept, and a line without it is still read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-audit-"));
  try {
    const log = logIn(dir);
    await appendFile(
      log.file,
      `{"time":"2026-12-18T10:00:00.000Z","actor":"cli","source":"cli","action":"share.del","target":"old","result":"ok"}\n`,
    );
    await log.append(entry("new", { action: "share.del", files: "partly" }));
    const entries = await log.read();
    assert.deepEqual(
      entries.map((found) => [found.target, found.files]),
      [
        ["new", "partly"],
        ["old", undefined],
      ],
    );
    assert.match(await readFile(log.file, "utf8"), /"files":"partly","result":"ok"\}\n$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
