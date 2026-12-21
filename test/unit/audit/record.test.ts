import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AuditLog } from "../../../src/audit/audit-log.ts";
import {
  auditFailed,
  CLI,
  failureOf,
  reachedSamba,
  writeEntry,
} from "../../../src/audit/record.ts";
import { FileLock } from "../../../src/config/lock.ts";
import { ConfigError } from "../../../src/config/store.ts";
import { ServiceError, type ServiceErrorCode } from "../../../src/errors.ts";
import { describeNotice } from "../../../src/samba/notices.ts";
import { SmbctlError } from "../../../src/samba/smbctl.ts";

async function withLog(run: (log: AuditLog, dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "posh-samba-record-"));
  try {
    const lock = new FileLock(dir, 10_000, "audit");
    await run(new AuditLog({ dir, lock, maxBytes: 10 * 1024 * 1024 }), dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("reachedSamba", () => {
  it("is true for errors that come from Samba or config.json", () => {
    assert.equal(reachedSamba(new SmbctlError("x", 1)), true);
    assert.equal(reachedSamba(new ConfigError("x", "y")), true);
    assert.equal(reachedSamba(new ServiceError("failed", "x")), true);
  });

  it("is false for refused changes and other errors", () => {
    const codes: ServiceErrorCode[] = ["invalid", "conflict", "stale", "busy", "not-found"];
    for (const code of codes) assert.equal(reachedSamba(new ServiceError(code, "x")), false, code);
    assert.equal(reachedSamba(new Error("x")), false);
  });
});

describe("writeEntry", () => {
  it("writes an ok entry", async () => {
    await withLog(async (log) => {
      const reason = await writeEntry(log, CLI, { action: "user.add", target: "alice" });
      assert.equal(reason, undefined);
      const [entry] = await log.read();
      assert.equal(entry?.actor, "cli");
      assert.equal(entry?.source, "cli");
      assert.equal(entry?.address, undefined);
      assert.equal(entry?.result, "ok");
      assert.equal(entry?.error, undefined);
    });
  });

  it("writes a failed entry, with the original only when it differs", async () => {
    await withLog(async (log) => {
      const what = { action: "share.add", target: "Data" } as const;
      await writeEntry(log, CLI, what, { error: "plain", original: "raw" });
      await writeEntry(log, CLI, what, { error: "same", original: "same" });
      const [same, differs] = await log.read();
      assert.equal(differs?.result, "failed");
      assert.equal(differs?.error, "plain");
      assert.equal(differs?.original, "raw");
      assert.equal(same?.error, "same");
      assert.equal(same?.original, undefined);
    });
  });

  it("returns the reason instead of throwing when the log cannot be written", async () => {
    await withLog(async (log) => {
      await mkdir(log.file);
      const reason = await writeEntry(log, CLI, { action: "user.add", target: "alice" });
      assert.equal(typeof reason, "string");
      assert.notEqual(reason, "");
    });
  });
});

describe("failureOf", () => {
  it("has the message and the original text of a translated error", () => {
    const error = new SmbctlError("plain", 1, "raw");
    assert.deepEqual(failureOf(error), { error: "plain", original: "raw" });
  });
});

it("describes the warning", () => {
  assert.equal(describeNotice(auditFailed("x")).text, "the audit log could not be written: x");
});
