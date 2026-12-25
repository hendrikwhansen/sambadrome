import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Config,
  commentSchema,
  configSchema,
  emptyConfig,
  formatIssues,
  shareNameSchema,
  sharePathSchema,
  timeMachineLimitSchema,
  typedLimitSchema,
  userNameSchema,
} from "../../../src/config/schema.ts";

function valid(change?: (config: Config) => void): unknown {
  const config: Config = {
    version: 1,
    revision: 4,
    shares: [
      {
        name: "Data",
        path: "data",
        comment: "Shared files",
        browseable: true,
        readOnly: false,
        access: [
          { user: "alice", level: "rw" },
          { user: "tv", level: "r" },
        ],
      },
    ],
    users: [
      { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" },
      { name: "tv", enabled: true, createdAt: "2026-12-18T10:05:00Z" },
    ],
  };
  change?.(config);
  return config;
}

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: string) =>
  schema.safeParse(value).success;

test("the example configuration and the empty configuration are valid", () => {
  assert.ok(configSchema.safeParse(valid()).success);
  assert.ok(configSchema.safeParse(emptyConfig()).success);
});

test("revision is a whole number from 0, and 0 when it is missing", () => {
  const withRevision = (revision: unknown) =>
    configSchema.safeParse({ ...(valid() as Config), revision });
  assert.equal(withRevision(undefined).data?.revision, 0);
  assert.equal(withRevision(12).data?.revision, 12);
  for (const bad of [-1, 1.5, "1", null]) assert.ok(!withRevision(bad).success, String(bad));
});

test("names: accepted and rejected forms", () => {
  for (const name of ["a", "Data", "1000", "a_b-c", "a".repeat(32)]) {
    assert.ok(ok(shareNameSchema, name), name);
    assert.ok(ok(userNameSchema, name), name);
  }
  for (const name of ["", "a".repeat(33), "-a", "_a", "a b", "a.b", "æ", "a\n"]) {
    assert.ok(!ok(shareNameSchema, name), JSON.stringify(name));
    assert.ok(!ok(userNameSchema, name), JSON.stringify(name));
  }
});

test("reserved names are rejected without regard to case", () => {
  for (const name of ["global", "Homes", "PRINTERS"]) assert.ok(!ok(shareNameSchema, name), name);
  for (const name of ["root", "Root", "webui", "shareowner", "wsdd", "WSDD", "avahi", "Avahi"]) {
    assert.ok(!ok(userNameSchema, name), name);
  }
});

test("paths: accepted", () => {
  for (const path of ["data", "a/b c/Året 2024", "...", "a[b]"]) {
    assert.ok(ok(sharePathSchema, path), path);
  }
});

test("paths: rejected", () => {
  const bad = [
    "",
    "/a",
    "a/",
    "a//b",
    ".",
    "..",
    "a/../b",
    " a",
    "a ",
    "x/ a/y",
    "a".repeat(256),
    `${"a".repeat(200)}/`.repeat(6).slice(0, -1),
    ...'%"\\:*?<>|'.split("").map((c) => `a${c}b`),
    "a\nb",
    "a\ud800b",
  ];
  for (const path of bad) assert.ok(!ok(sharePathSchema, path), JSON.stringify(path));
  assert.ok(Buffer.byteLength(bad[11] as string) > 1024);
});

test("comments", () => {
  assert.ok(ok(commentSchema, "a".repeat(128)));
  assert.ok(!ok(commentSchema, "a".repeat(129)));
  assert.ok(ok(commentSchema, ""));
  for (const c of ["a%b", 'a"b', "a\\b", "a\nb", "a\u2028b"]) {
    assert.ok(!ok(commentSchema, c), JSON.stringify(c));
  }
  assert.equal(commentSchema.parse("  x  "), "x");
});

test("configuration rules", () => {
  const rejects = (change: (config: Config) => void) =>
    assert.ok(!configSchema.safeParse(valid(change)).success);
  rejects((c) => c.users.push({ name: "ALICE", enabled: true, createdAt: "2026-12-18T10:00:00Z" }));
  rejects((c) => c.shares.push({ ...(c.shares[0] as Config["shares"][0]), name: "data" }));
  rejects((c) => c.shares[0]?.access.push({ user: "alice", level: "r" }));
  rejects((c) => c.shares[0]?.access.push({ user: "bob", level: "r" }));
  rejects((c) => c.shares[0]?.access.push({ user: "Alice", level: "r" }));
  rejects((c) => {
    (c as unknown as Record<string, unknown>).extra = 1;
  });
  rejects((c) => {
    delete (c.shares[0] as Partial<Config["shares"][0]>).comment;
  });
  rejects((c) => {
    (c as { version: number }).version = 0;
  });
  rejects((c) => {
    (c.users[0] as { createdAt: string }).createdAt = "yesterday";
  });
});

test("formatIssues names the field and separates problems", () => {
  const bad = valid((c) => {
    (c.shares[0] as { path: string }).path = "";
  });
  const one = configSchema.safeParse(bad);
  assert.ok(!one.success);
  assert.match(formatIssues(one.error), /^shares\[0\]\.path: /);
  const two = configSchema.safeParse(
    valid((c) => {
      (c.shares[0] as { path: string }).path = "";
      (c.users[1] as { name: string }).name = "root";
    }),
  );
  assert.ok(!two.success);
  assert.ok(formatIssues(two.error).includes("; "));
});

test("the limit of a Time Machine share is a whole number of GB from 1 to 1,000,000", () => {
  for (const limit of [1, 500, 1_000_000]) {
    assert.ok(timeMachineLimitSchema.safeParse(limit).success, String(limit));
  }
  for (const limit of [0, -1, 1.5, 1_000_001, "500", null, Number.NaN]) {
    assert.ok(!timeMachineLimitSchema.safeParse(limit).success, String(limit));
  }
});

test("a typed limit is text with a whole number of GB from 1 to 1,000,000", () => {
  for (const text of ["500", " 500 "]) assert.equal(typedLimitSchema.parse(text), 500);
  assert.equal(typedLimitSchema.parse("1000000"), 1_000_000);
  for (const text of ["", "0", "05", "1e3", "-1", "1.5", "1000001", "500 GB"]) {
    assert.ok(!ok(typedLimitSchema, text), text);
  }
});

type ConfigShare = Config["shares"][0];

/** The limit in GB of a Time Machine share, or "none" when it has no limit. */
type Limit = number | "none";

/** An ordinary share, or a Time Machine share when a limit or "none" is given. */
const aShare = (name: string, path: string, limit?: Limit): ConfigShare => ({
  name,
  path,
  comment: "",
  browseable: true,
  readOnly: false,
  access: [],
  ...(limit === "none" ? { timeMachine: true as const } : {}),
  ...(typeof limit === "number" ? { timeMachineGB: limit } : {}),
});

const withShares = (...shares: ConfigShare[]) =>
  configSchema.safeParse({ ...emptyConfig(), shares });

test("a Time Machine share is valid, but not when it is read-only", () => {
  const share = aShare("Mac", "mac", 500);
  assert.deepEqual(withShares(share).data?.shares, [share]);
  const result = withShares(aShare("Data", "data"), { ...share, readOnly: true });
  assert.ok(!result.success);
  assert.match(formatIssues(result.error), /^shares\[1\]\.readOnly: /);
});

test("Time Machine without a limit is written as true, and only without a limit", () => {
  const share = aShare("Mac", "mac", "none");
  assert.deepEqual(withShares(share).data?.shares, [share]);
  const refused: [object, RegExp][] = [
    [
      { ...share, timeMachineGB: 500 },
      /^shares\[0\]\.timeMachine: must be left out when there is a limit \(timeMachineGB\)$/,
    ],
    [{ ...share, timeMachine: false }, /^shares\[0\]\.timeMachine: /],
    [{ ...share, readOnly: true }, /^shares\[0\]\.readOnly: /],
  ];
  for (const [bad, message] of refused) {
    const result = configSchema.safeParse({ ...emptyConfig(), shares: [bad] });
    assert.ok(!result.success);
    assert.match(formatIssues(result.error), message);
  }
});

test("a configuration with a limit is parsed to the same object", () => {
  const config = { ...emptyConfig(), shares: [aShare("Mac", "mac", 500)] };
  const parsed = configSchema.parse(config);
  assert.deepEqual(parsed, config);
  assert.ok(!("timeMachine" in (parsed.shares[0] ?? {})));
});

test("the folder of a Time Machine share is not used by another share", () => {
  const refused: [string, string][] = [
    ["mac", "mac"],
    ["mac/a", "mac"],
    ["a", "a/mac"],
    ["my mac", "my  mac"],
    ["my  mac/a", "my mac"],
  ];
  const accepted: [string, string][] = [
    ["mac", "mac2"],
    ["mac", "Mac"],
    ["a/mac", "a/data"],
  ];
  const limits: [Limit | undefined, Limit | undefined][] = [
    [500, undefined],
    [undefined, 500],
    [500, 500],
    ["none", undefined],
    [undefined, "none"],
    ["none", 500],
  ];
  for (const [first, second] of limits) {
    for (const [a, b] of [...refused, ...accepted]) {
      const ok = accepted.some(([x, y]) => x === a && y === b);
      for (const [one, two] of [
        [a, b],
        [b, a],
      ] as const) {
        const result = withShares(aShare("One", one, first), aShare("Two", two, second));
        assert.equal(result.success, ok, `${one} (${first}) and ${two} (${second})`);
      }
    }
  }
  assert.ok(withShares(aShare("One", "data"), aShare("Two", "data")).success);
});

test("an overlap names both shares, once for each pair", () => {
  const message = (result: ReturnType<typeof withShares>) =>
    result.error === undefined ? "" : formatIssues(result.error);
  assert.equal(
    message(withShares(aShare("Data", "a"), aShare("Mac", "a/mac", 500))),
    "shares[1].path: must not be the folder of the share 'Data' (/shares/a), or inside or above it, because 'Mac' is a Time Machine share",
  );
  assert.equal(
    message(withShares(aShare("Mac", "a/mac", 500), aShare("Data", "a"))),
    "shares[1].path: must not be the folder of the share 'Mac' (/shares/a/mac), or inside or above it, because 'Mac' is a Time Machine share",
  );
  const three = withShares(aShare("A", "x", 1), aShare("B", "x", 1), aShare("C", "y", 1));
  assert.equal(three.error?.issues.length, 1);
});

test("a configuration without a limit gets no new field", () => {
  assert.deepEqual(configSchema.parse(valid()), valid());
});

const inStorage = (share: ConfigShare, storage: string): ConfigShare => ({ ...share, storage });

test("a share can name its storage", () => {
  for (const storage of ["media", "shares", "Disk_2"]) {
    const share = inStorage(aShare("Data", "data"), storage);
    assert.deepEqual(withShares(share).data?.shares, [share], storage);
  }
  for (const storage of ["", "a/b", "..", "my disk"]) {
    const result = withShares(inStorage(aShare("Data", "data"), storage));
    assert.ok(!result.success, storage);
    assert.match(formatIssues(result.error), /^shares\[0\]\.storage: /);
  }
});

test("folders are only compared within a storage", () => {
  const one = aShare("One", "mac", 500);
  const two = aShare("Two", "mac", 500);
  assert.ok(withShares(one, inStorage(two, "media")).success);
  assert.ok(!withShares(inStorage(one, "media"), inStorage(two, "media")).success);
  // Written out, "shares" is the same as left out.
  const result = withShares(one, inStorage(two, "shares"));
  assert.ok(!result.success);
  assert.match(formatIssues(result.error), /\(\/shares\/mac\)/);
});
