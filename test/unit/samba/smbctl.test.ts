import assert from "node:assert/strict";
import { test } from "node:test";
import type { User } from "../../../src/config/schema.ts";
import { type RunCommand, Smbctl, SmbctlError } from "../../../src/samba/smbctl.ts";

interface Call {
  file: string;
  args: readonly string[];
  stdin: string;
}

function fake(stderr = ""): { run: RunCommand; calls: Call[] } {
  const calls: Call[] = [];
  const run: RunCommand = async (file, args, stdin) => {
    calls.push({ file, args, stdin });
    return { stdout: "", stderr };
  };
  return { run, calls };
}

test("apply runs smbctl through sudo with the text on stdin", async () => {
  const { run, calls } = fake();
  await new Smbctl(run).apply("[global]\n");
  assert.deepEqual(calls, [
    { file: "sudo", args: ["-n", "/usr/local/bin/smbctl", "apply"], stdin: "[global]\n" },
  ]);
});

test("syncUsers sends one line per user and returns the warnings", async () => {
  const { run, calls } = fake("warning: one\n\nwarning: two\n");
  const users = [
    { name: "alice", enabled: true },
    { name: "tv", enabled: false },
  ] as User[];
  const warnings = await new Smbctl(run).syncUsers(users);
  assert.equal(calls[0]?.stdin, "alice enabled\ntv disabled\n");
  assert.deepEqual(calls[0]?.args, ["-n", "/usr/local/bin/smbctl", "sync-users"]);
  assert.deepEqual(warnings, ["warning: one", "warning: two"]);
});

test("an error from the runner is passed on", async () => {
  const run: RunCommand = async () => {
    throw new SmbctlError("refused", 2);
  };
  await assert.rejects(new Smbctl(run).apply(""), (error: unknown) => {
    assert.ok(error instanceof SmbctlError);
    assert.equal(error.exitCode, 2);
    return true;
  });
});
