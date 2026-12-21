import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { FileLock } from "../../../src/config/lock.ts";
import { ServiceError } from "../../../src/errors.ts";

const DEAD_PID = "999999999";

async function withDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "sambadrome-lock-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Counts how many actions run at once. */
function tracker() {
  let running = 0;
  let overlapped = false;
  let done = 0;
  return {
    async action(): Promise<void> {
      running++;
      if (running > 1) overlapped = true;
      await sleep(20);
      running--;
      done++;
    },
    get overlapped() {
      return overlapped;
    },
    get done() {
      return done;
    },
  };
}

test("three actions started together never overlap", async () => {
  await withDir(async (dir) => {
    const lock = new FileLock(dir);
    const t = tracker();
    await Promise.all([lock.run(t.action), lock.run(t.action), lock.run(t.action)]);
    assert.equal(t.done, 3);
    assert.equal(t.overlapped, false);
    assert.deepEqual(await readdir(dir), []);
  });
});

test("the lock is released when the action throws", async () => {
  await withDir(async (dir) => {
    const lock = new FileLock(dir);
    await assert.rejects(
      lock.run(async () => {
        throw new Error("boom");
      }),
      /boom/,
    );
    assert.equal(await lock.run(async () => "ok"), "ok");
    assert.deepEqual(await readdir(dir), []);
  });
});

test("a lock file with a PID that does not run is taken over", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "config.lock"), DEAD_PID);
    assert.equal(await new FileLock(dir).run(async () => "ok"), "ok");
    assert.deepEqual(await readdir(dir), []);
  });
});

test("several waiting locks find a stale lock and still never overlap", async () => {
  for (let round = 0; round < 5; round++) {
    await withDir(async (dir) => {
      await writeFile(join(dir, "config.lock"), DEAD_PID);
      const t = tracker();
      await Promise.all(Array.from({ length: 5 }, () => new FileLock(dir).run(t.action)));
      assert.equal(t.done, 5);
      assert.equal(t.overlapped, false);
      assert.deepEqual(await readdir(dir), []);
    });
  }
});

test("a slow process does not remove the new lock of a faster one", async (t) => {
  await withDir(async (dir) => {
    const file = join(dir, "config.lock");
    await writeFile(file, DEAD_PID);
    const real = process.kill;
    let calls = 0;
    t.mock.method(process, "kill", (pid: number, signal?: string | number) => {
      if (++calls === 1) {
        // Another process takes over the stale lock and holds a new one before this one looks again.
        writeFileSync(file, String(process.pid));
        throw Object.assign(new Error("no such process"), { code: "ESRCH" });
      }
      return real(pid, signal);
    });
    await assert.rejects(
      new FileLock(dir, 300).run(async () => "ok"),
      (error: unknown) => error instanceof ServiceError && error.code === "busy",
    );
    assert.equal(await readFile(file, "utf8"), String(process.pid));
  });
});

test("a stale lock with a takeover in progress is left as it was and gives busy", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "config.lock"), DEAD_PID);
    await writeFile(join(dir, "config.lock.takeover"), DEAD_PID);
    await assert.rejects(
      new FileLock(dir, 300).run(async () => "ok"),
      (error: unknown) => {
        assert.ok(error instanceof ServiceError);
        assert.equal(error.code, "busy");
        return true;
      },
    );
    assert.deepEqual((await readdir(dir)).sort(), ["config.lock", "config.lock.takeover"]);
  });
});

test("a lock held by a running process gives busy", async () => {
  await withDir(async (dir) => {
    await writeFile(join(dir, "config.lock"), String(process.pid));
    await assert.rejects(
      new FileLock(dir, 300).run(async () => "ok"),
      (error: unknown) => {
        assert.ok(error instanceof ServiceError);
        assert.equal(error.code, "busy");
        return true;
      },
    );
    assert.deepEqual(await readdir(dir), ["config.lock"]);
  });
});

test("a lock with a name uses its own files and does not block the config lock", async () => {
  await withDir(async (dir) => {
    const audit = new FileLock(dir, 300, "audit");
    const config = new FileLock(dir, 300);
    await audit.run(async () => {
      assert.deepEqual(await readdir(dir), ["audit.lock"]);
      await config.run(async () => {
        assert.deepEqual((await readdir(dir)).sort(), ["audit.lock", "config.lock"]);
      });
    });
    assert.deepEqual(await readdir(dir), []);
  });
});
