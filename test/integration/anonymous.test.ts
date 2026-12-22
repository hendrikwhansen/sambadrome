import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Result, Stack } from "./harness.ts";

// What Samba tells a client without a valid login about shares and users.

const stack = new Stack();

const alice = "alice%alice-first-pw1";
const comment = "Shared files";
const hiddenComment = "Hidden comment";

/** Runs sambadrome and fails the test with its stderr if the exit code is not 0. */
async function cli(stdin: string, ...args: string[]): Promise<void> {
  const result = await stack.sambaInput(stdin ? `${stdin}\n` : "", "sambadrome", ...args);
  assert.equal(result.code, 0, `sambadrome ${args.join(" ")}: ${result.stderr}`);
}

before(async () => {
  await stack.up();
  await cli("alice-first-pw1", "user", "add", "alice");
  await cli("", "share", "add", "Data", "--path", "data", "--comment", comment);
  const hidden = ["--path", "hidden-folder", "--comment", hiddenComment, "--hidden"];
  await cli("", "share", "add", "Secret", ...hidden);
  await cli("", "access", "grant", "Data", "alice", "rw");
});
after(() => stack.destroy());

const list = (login: string) => stack.client("smbclient", "-L", "//samba", "-U", login);
const rpc = (login: string, command: string) =>
  stack.client("rpcclient", "samba", "-U", login, "-c", command);

/** Every way to ask, and something that only a logged-in user may get in the answer. */
const questions: [string, (login: string) => Promise<Result>, RegExp][] = [
  ["the list of shares", list, /Data +Disk +Shared files/],
  ["the user names", (login) => rpc(login, "enumdomusers"), /user:\[alice\]/],
  ["the user details", (login) => rpc(login, "querydispinfo"), /Account: alice/],
  ["one account", (login) => rpc(login, "queryuser alice"), /Password last set Time/],
  ["all shares", (login) => rpc(login, "netshareenumall"), /netname: Data/],
  ["a hidden share", (login) => rpc(login, "netsharegetinfo Secret"), /hidden-folder/],
];

const logins = [
  // An empty name and an empty password: an anonymous session.
  ["an anonymous session", "%", /NT_STATUS_ACCESS_DENIED/],
  ["a wrong password", "alice%wrong-password", /NT_STATUS_LOGON_FAILURE/],
  ["an unknown user", "mallory%wrong-password", /NT_STATUS_LOGON_FAILURE/],
] as const;

const leak = /alice|netname|Data|hidden-folder|Shared files|Hidden comment/;

/** Fails unless every question is refused. */
async function assertRefused(login: string, refusal: RegExp): Promise<void> {
  for (const [what, ask] of questions) {
    const result = await ask(login);
    const output = result.stdout + result.stderr;
    assert.notEqual(result.code, 0, `${what}: ${output}`);
    assert.match(output, refusal, what);
    // Not stderr: without one of its own, it holds the command line, with the user name in it.
    assert.doesNotMatch(result.stdout, leak, what);
  }
}

describe("a client without a valid login", () => {
  for (const [who, login, refusal] of logins) {
    it(`gets no share, user name or account detail with ${who}`, () =>
      assertRefused(login, refusal));
  }
});

describe("an SMB user", () => {
  // The same questions, so that a refusal above is not only a question that never works.
  it("gets an answer to every question", async () => {
    for (const [what, ask, answer] of questions) {
      const result = await ask(alice);
      assert.equal(result.code, 0, `${what}: ${result.stderr}`);
      assert.match(result.stdout, answer, what);
    }
  });

  it("sees the visible shares and not the hidden one", async () => {
    const result = await list(alice);
    assert.match(result.stdout, /Data +Disk/);
    assert.doesNotMatch(result.stdout, /Secret/);
  });
});

describe("a container with an smb.conf from before", () => {
  it("gets the setting at the next start", async () => {
    const setting = "restrict anonymous = 2";
    const script = `sed -i '/${setting}/d' /etc/samba/smb.conf`;
    const removed = await stack.samba("sh", "-c", script);
    assert.equal(removed.code, 0, removed.stderr);
    assert.doesNotMatch((await stack.samba("cat", "/etc/samba/smb.conf")).stdout, /restrict/);

    await stack.restart();
    assert.match((await stack.samba("cat", "/etc/samba/smb.conf")).stdout, new RegExp(setting));
    await assertRefused("%", /NT_STATUS_ACCESS_DENIED/);
  });
});
