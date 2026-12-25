import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { type Result, Stack } from "./harness.ts";

// Which versions of SMB a client may speak: SMB 2.0.2 and newer, and never SMB 1.

const stack = new Stack();

const login = "scanner%scanner-first-pw1";
const anonymous = "%";

/** Options that make smbclient offer only these versions. */
const versions = (min: string, max = min): string[] => [
  `--option=client min protocol=${min}`,
  `--option=client max protocol=${max}`,
];
const only202 = versions("SMB2_02");
const onlySmb1 = versions("NT1");
// Offers SMB 1 and 2.0.2, as an old scanner does.
const oldScanner = versions("NT1", "SMB2_02");

/** Runs sambadrome and fails the test with its stderr if the exit code is not 0. */
async function cli(stdin: string, ...args: string[]): Promise<string> {
  const result = await stack.sambaInput(stdin ? `${stdin}\n` : "", "sambadrome", ...args);
  assert.equal(result.code, 0, `sambadrome ${args.join(" ")}: ${result.stderr}`);
  return result.stdout;
}

/** Runs one smbclient command on a new connection. */
const smb = (share: string, user: string, command: string, ...options: string[]): Promise<Result> =>
  stack.client("smbclient", `//samba/${share}`, "-U", user, ...options, "-c", command);

async function assertRefused(
  share: string,
  user: string,
  refusal: RegExp,
  ...options: string[]
): Promise<void> {
  const result = await smb(share, user, "ls", ...options);
  const output = result.stdout + result.stderr;
  assert.equal(result.code, 1, `${share} as ${user}: ${output}`);
  assert.match(output, refusal, `${share} as ${user}`);
}

/** Writes a file to Scans, reads it again and compares the two. */
async function assertWrites(name: string, ...options: string[]): Promise<void> {
  const copy = `/tmp/${name}`;
  const command = `put /etc/hostname ${name}; get ${name} ${copy}`;
  const result = await smb("Scans", login, command, ...options);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const same = await stack.client("cmp", "/etc/hostname", copy);
  assert.equal(same.code, 0, same.stdout + same.stderr);
}

before(async () => {
  await stack.up();
  await cli("scanner-first-pw1", "user", "add", "scanner");
  await cli("", "share", "add", "Scans", "--path", "scans");
  await cli("", "share", "add", "Data", "--path", "data");
  await cli("", "access", "grant", "Scans", "scanner", "rw");
});
after(() => stack.destroy());

describe("a client that only knows SMB 2.0.2", () => {
  it("writes and reads a file in its share", () => assertWrites("plain.txt", ...only202));

  it("does so with signing demanded", () =>
    assertWrites("signed.txt", ...only202, "--client-protection=sign"));

  it("is refused in a share without access", () =>
    assertRefused("Data", login, /NT_STATUS_ACCESS_DENIED/, ...only202));

  it("is refused with a wrong password", () =>
    assertRefused("Scans", "scanner%wrong-password", /NT_STATUS_LOGON_FAILURE/, ...only202));
});

describe("a client without a name", () => {
  for (const [which, options] of [
    ["with only SMB 2.0.2", only202],
    ["with any version", []],
  ] as const) {
    it(`is refused in every share ${which}`, async () => {
      for (const share of ["Scans", "Data"]) {
        await assertRefused(share, anonymous, /NT_STATUS_ACCESS_DENIED/, ...options);
      }
    });
  }
});

describe("a client that offers SMB 1 and 2.0.2", () => {
  it("writes to its share", () => assertWrites("offers-both.txt", ...oldScanner));

  it("is connected with SMB 2.0.2", async () => {
    const client = await stack.connect("Scans", login, ...oldScanner);
    try {
      assert.match(await cli("", "status"), /scanner.*SMB2_02/);
    } finally {
      client.close();
    }
  });
});

describe("a client that only knows SMB 1", () => {
  const refusal = /Protocol negotiation .* \(for a protocol between NT1 and NT1\) failed/;

  it("is refused as a user with access", () => assertRefused("Scans", login, refusal, ...onlySmb1));

  it("is refused without a name", () => assertRefused("Scans", anonymous, refusal, ...onlySmb1));
});

describe("a newer client", () => {
  for (const version of ["SMB2_10", "SMB3_11"]) {
    it(`works with only ${version}`, () => assertWrites(`${version}.txt`, ...versions(version)));
  }
});

// Last, because it restarts the container.
describe("a container with an smb.conf from before", () => {
  const smbConf = async (): Promise<string> =>
    (await stack.samba("cat", "/etc/samba/smb.conf")).stdout;

  it("accepts SMB 2.0.2 after the next start", async () => {
    const script = "sed -i 's/SMB2_02/SMB2_10/' /etc/samba/smb.conf";
    const changed = await stack.samba("sh", "-c", script);
    assert.equal(changed.code, 0, changed.stderr);
    assert.match(await smbConf(), /^ {3}server min protocol = SMB2_10$/m);

    await stack.restart();
    assert.match(await smbConf(), /^ {3}server min protocol = SMB2_02$/m);
    await assertWrites("after-restart.txt", ...only202);
  });
});
