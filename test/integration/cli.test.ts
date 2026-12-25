import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Stack, waitFor } from "./harness.ts";

const stack = new Stack();

before(() => stack.up());
after(() => stack.destroy());

/** Runs sambadrome the way "docker exec -i" does, with the password on stdin. */
const cli = (stdin: string, ...args: string[]) => stack.sambaInput(stdin, "sambadrome", ...args);

describe("sambadrome CLI", () => {
  it("lists every command in --help", async () => {
    const result = await cli("", "--help");
    assert.equal(result.code, 0, result.stderr);
    for (const name of [
      "user list",
      "user add",
      "user passwd",
      "user enable",
      "user disable",
      "user del",
      "share list",
      "share add",
      "share edit",
      "share del",
      "access grant",
      "access revoke",
      "status",
      "reset-admin",
    ]) {
      assert.ok(result.stdout.includes(`sambadrome ${name}`), name);
    }
  });

  it("ends a command with exit code 137 when a disk never answers", async () => {
    // Opening a FIFO that nobody writes to never returns, like a question to such a disk.
    const setup = await stack.samba(
      "sh",
      "-ec",
      `mkfifo -m 0644 /tmp/stuck.fifo
printf '%s\\n' 'import { open } from "node:fs";' 'open("/tmp/stuck.fifo", "r", () => {});' >/tmp/stuck.mjs
chmod 0644 /tmp/stuck.mjs`,
    );
    assert.equal(setup.code, 0, setup.stderr);
    try {
      // "timeout" ends the command with 143 if nothing else does, so that no process is left.
      const script = "NODE_OPTIONS=--import=/tmp/stuck.mjs exec timeout 60 sambadrome share list";
      const started = Date.now();
      const result = await stack.samba("sh", "-ec", script);
      assert.equal(result.code, 137, result.stderr);
      assert.match(result.stdout, /NAME/);
      assert.ok(Date.now() - started >= 15_000, "ended before the disk had its 15 seconds");
    } finally {
      await stack.samba("rm", "-f", "/tmp/stuck.fifo", "/tmp/stuck.mjs");
    }
  });

  it("shows the status of smbd", async () => {
    const result = await cli("", "status");
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stdout.includes("smbd is running (Samba "), result.stdout);
  });

  it("creates a user and a share that a client can use", async () => {
    const user = await cli("secret123\n", "user", "add", "alice");
    assert.equal(user.code, 0, user.stderr);
    const share = await cli("", "share", "add", "data", "--comment", "Files");
    assert.equal(share.code, 0, share.stderr);
    const grant = await cli("", "access", "grant", "data", "alice", "rw");
    assert.equal(grant.code, 0, grant.stderr);

    const put = await stack.smb("data", "alice%secret123", "put /etc/hostname hello.txt");
    assert.equal(put.code, 0, put.stderr);
    const ls = await stack.smb("data", "alice%secret123", "ls");
    assert.match(ls.stdout, /hello\.txt/);

    const shares = await cli("", "share", "list");
    assert.match(shares.stdout, /data\s+shares\s+data\s+yes\s+no\s+-\s+alice:rw\s+Files/);
    const users = await cli("", "user", "list");
    assert.match(users.stdout, /alice\s+enabled\s+\S+\s+data:rw/);
  });

  it("runs the code as webui, so config.json is not owned by root", async () => {
    const added = await cli("", "share", "add", "owned");
    assert.equal(added.code, 0, added.stderr);
    const owner = await stack.samba("stat", "-c", "%u:%g", "/data/config/config.json");
    assert.equal(owner.stdout.trim(), "64000:100");
  });

  it("refuses a missing password without a terminal and says what to do", async () => {
    const result = await cli("", "user", "add", "bob");
    assert.equal(result.code, 1);
    assert.match(result.stderr, /docker exec -it/);
  });

  it("asks for the password on a terminal, without echoing it", async () => {
    const install = await stack.samba("apk", "add", "-q", "--no-cache", "util-linux-misc");
    assert.equal(install.code, 0, install.stderr);
    // The pauses matter: what is sent before the prompt is echoed by the terminal itself.
    const script =
      '{ sleep 3; echo newsecret1; sleep 2; echo newsecret1; sleep 1; } | script -qec "sambadrome user passwd alice" /dev/null';
    const result = await stack.samba("sh", "-c", script);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /Password: /);
    assert.match(result.stdout, /Repeat the password: /);
    assert.ok(!result.stdout.includes("newsecret1"), "the password was echoed");

    const login = await stack.smb("data", "alice%newsecret1", "ls");
    assert.equal(login.code, 0, login.stderr);
  });

  it("warns about a folder with another owner and leaves it alone", async () => {
    const made = await stack.samba("install", "-d", "-o", "0", "-g", "0", "/shares/rootdir");
    assert.equal(made.code, 0, made.stderr);
    const result = await cli("", "share", "add", "rootdir");
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /warning: .*sudo chown -R 1234:100 '\.\/rootdir'/s);
    const owner = await stack.samba("stat", "-c", "%u:%g", "/shares/rootdir");
    assert.equal(owner.stdout.trim(), "0:0");
  });

  it("reset-admin deletes a damaged admin.json and the setup token is logged again", async () => {
    const damaged = await stack.samba(
      "sh",
      "-c",
      "echo '{' > /data/config/admin.json && chown webui /data/config/admin.json",
    );
    assert.equal(damaged.code, 0, damaged.stderr);
    await waitFor("the web UI to close", async () =>
      (await stack.logs()).includes("the web UI is closed"),
    );
    const config = await stack.samba("cat", "/data/config/config.json");
    const tokens = async () => (await stack.logs()).split("sambadrome: setup token:").length - 1;
    const before = await tokens();

    const reset = await stack.samba("reset-admin");
    assert.equal(reset.code, 0, reset.stderr);
    assert.match(reset.stdout, /^The admin password was deleted\./);
    const gone = await stack.samba("test", "-e", "/data/config/admin.json");
    assert.equal(gone.code, 1);
    assert.equal((await stack.samba("cat", "/data/config/config.json")).stdout, config.stdout);
    await waitFor("a new setup token", async () => (await tokens()) > before, 10);

    const again = await stack.samba("sambadrome", "reset-admin");
    assert.equal(again.code, 0, again.stderr);
    assert.match(again.stdout, /^There is no admin password\./);
  });
});
