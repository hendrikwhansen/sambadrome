import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Result, Stack } from "./harness.ts";

const stack = new Stack();

const alicePassword = "alice-first-pw1";
const tvPassword = "tv-first-pw-1";
const alice = `alice%${alicePassword}`;
const tv = `tv%${tvPassword}`;

/** Runs posh-samba and fails the test with its stderr if the exit code is not 0. */
async function cli(stdin: string, ...args: string[]): Promise<Result> {
  const result = await stack.sambaInput(stdin ? `${stdin}\n` : "", "posh-samba", ...args);
  assert.equal(result.code, 0, `posh-samba ${args.join(" ")}: ${result.stderr}`);
  return result;
}

const canLogin = async (share: string, login: string): Promise<boolean> =>
  (await stack.smb(share, login, "ls")).code === 0;

const read = async (path: string): Promise<string> => {
  const result = await stack.samba("cat", path);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
};

before(async () => {
  await stack.up();
  await cli(alicePassword, "user", "add", "alice");
  await cli(tvPassword, "user", "add", "tv");
  await cli("", "user", "disable", "tv");
  await cli("", "share", "add", "Data", "--path", "data", "--comment", "Shared files");
  await cli("", "share", "add", "Other", "--path", "other");
  await cli("", "access", "grant", "Data", "alice", "rw");
  await cli("", "access", "grant", "Other", "alice", "rw");
  const put = await stack.smb("Data", alice, "put /etc/hostname old.txt");
  assert.equal(put.code, 0, put.stderr);
});
after(() => stack.destroy());

describe("recreating the container", () => {
  it("keeps shares, users and passwords", async () => {
    const users = (await cli("", "user", "list")).stdout;
    const shares = (await cli("", "share", "list")).stdout;
    await stack.down();
    await stack.up();
    assert.equal((await cli("", "user", "list")).stdout, users);
    assert.equal((await cli("", "share", "list")).stdout, shares);

    const get = await stack.smb("Data", alice, "get old.txt /tmp/old-copy");
    assert.equal(get.code, 0, get.stderr);
    assert.equal((await stack.client("test", "-s", "/tmp/old-copy")).code, 0);
    const put = await stack.smb("Data", alice, "put /etc/hostname new.txt");
    assert.equal(put.code, 0, put.stderr);
    assert.equal((await stack.client("test", "-e", "/shares/data/new.txt")).code, 0);
    assert.equal(await canLogin("Data", tv), false, "a disabled user");
  });

  it("warns about users without a Samba password when the state is gone", async () => {
    const removed = await stack.samba("sh", "-c", "rm -rf /var/lib/samba/*");
    assert.equal(removed.code, 0, removed.stderr);
    await stack.down();
    await stack.up();
    const logs = await stack.logs();
    assert.match(logs, /warning: .*alice.*no Samba password/);
    assert.equal(await canLogin("Data", alice), false);
    await cli(alicePassword, "user", "passwd", "alice");
    assert.equal(await canLogin("Data", alice), true);
  });

  it("starts when a share's folder is gone, and does not create it", async () => {
    const removed = await stack.samba("rm", "-rf", "/shares/other");
    assert.equal(removed.code, 0, removed.stderr);
    await stack.down();
    await stack.up();
    assert.match(await stack.logs(), /warning: the folder \/shares\/other of share 'Other'/);
    assert.equal((await stack.client("test", "-e", "/shares/other")).code, 1);
  });
});

describe("a user name of which only the case is changed in config.json", () => {
  const rename = async (from: string, to: string): Promise<void> => {
    const config = await read("/data/config/config.json");
    const write = await stack.sambaInput(
      config.replaceAll(`"${from}"`, `"${to}"`),
      "sh",
      "-c",
      "cat > /data/config/config.json",
    );
    assert.equal(write.code, 0, write.stderr);
  };

  it("survives a plain restart and can log in after getting a new password", async () => {
    assert.equal(await canLogin("Data", alice), true);
    await rename("alice", "Alice");
    await stack.restart();
    assert.match(await stack.logs(), /warning: .*'Alice' has no Samba password/);
    assert.equal(await canLogin("Data", alice), false);
    await cli(alicePassword, "user", "passwd", "Alice");
    assert.equal(await canLogin("Data", alice), true);

    await rename("Alice", "alice");
    await stack.restart();
    await cli(alicePassword, "user", "passwd", "alice");
    assert.equal(await canLogin("Data", alice), true);
  });
});

describe("a change that testparm rejects", () => {
  it("leaves config.json, smb.conf and the shares as they were", async () => {
    // Only the revision is new after a change that was undone.
    const content = async () => {
      const { revision, ...rest } = JSON.parse(await read("/data/config/config.json"));
      assert.equal(typeof revision, "number");
      return rest;
    };
    const config = await content();
    const smbConf = await read("/etc/samba/smb.conf");
    const prepare = await stack.samba(
      "sh",
      "-c",
      "cp -p /usr/bin/testparm /usr/bin/testparm.real && printf '#!/bin/sh\\nexit 1\\n' > /usr/bin/testparm && chmod 755 /usr/bin/testparm",
    );
    assert.equal(prepare.code, 0, prepare.stderr);
    try {
      const result = await stack.sambaInput("", "posh-samba", "share", "add", "New");
      assert.equal(result.code, 1, result.stderr);
      assert.deepEqual(await content(), config);
      assert.equal(await read("/etc/samba/smb.conf"), smbConf);
      assert.equal(await canLogin("Data", alice), true);
    } finally {
      const restore = await stack.samba("mv", "-f", "/usr/bin/testparm.real", "/usr/bin/testparm");
      assert.equal(restore.code, 0, restore.stderr);
    }
  });
});

describe("an interrupted change", () => {
  it("is completed by running the command again", async () => {
    // The state was removed earlier in this stack, so tv needs a Samba password first.
    await cli(tvPassword, "user", "passwd", "tv");
    await cli("", "user", "enable", "tv");
    await cli("", "access", "grant", "Data", "tv", "r");
    assert.equal(await canLogin("Data", tv), true);

    // As if "access revoke" was stopped after config.json was written and before Samba was told.
    const config = JSON.parse(await read("/data/config/config.json"));
    for (const share of config.shares) {
      share.access = share.access.filter((entry: { user: string }) => entry.user !== "tv");
    }
    const write = await stack.sambaInput(
      JSON.stringify(config, null, 2),
      "sh",
      "-c",
      "cat > /data/config/config.json",
    );
    assert.equal(write.code, 0, write.stderr);
    assert.equal(await canLogin("Data", tv), true, "Samba has not been told yet");

    const revoke = await stack.sambaInput("", "posh-samba", "access", "revoke", "Data", "tv");
    assert.equal(revoke.code, 0, revoke.stderr);
    assert.equal(await canLogin("Data", tv), false);
    assert.equal(await canLogin("Data", alice), true);
  });
});
