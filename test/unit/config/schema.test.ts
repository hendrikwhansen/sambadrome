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
