import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { test } from "node:test";
import {
  checkAdminPassword,
  hashPassword,
  verifyPassword,
} from "../../../src/auth/password-hash.ts";
import { ServiceError } from "../../../src/errors.ts";

test("a password matches its own hash and not another one", async () => {
  const hash = await hashPassword("correct horse battery");
  assert.equal(await verifyPassword("correct horse battery", hash), true);
  assert.equal(await verifyPassword("correct horse batterz", hash), false);
});

test("two hashes of the same password differ, and the hash has the expected form", async () => {
  const [a, b] = await Promise.all([
    hashPassword("correct horse battery"),
    hashPassword("correct horse battery"),
  ]);
  assert.notEqual(a, b);
  assert.ok(a.startsWith("scrypt$32768$8$3$"));
  assert.ok(!a.includes("correct horse battery"));
});

test("é as one or two code points is the same password", async () => {
  const hash = await hashPassword("caf\u00e9 caf\u00e9 caf\u00e9");
  assert.equal(await verifyPassword("cafe\u0301 cafe\u0301 cafe\u0301", hash), true);
});

test("a hash with other parameters still verifies", async () => {
  const salt = randomBytes(16);
  const key = scryptSync("correct horse battery", salt, 32, { N: 16384, r: 8, p: 3 });
  const hash = `scrypt$16384$8$3$${salt.toString("base64url")}$${key.toString("base64url")}`;
  assert.equal(await verifyPassword("correct horse battery", hash), true);
  assert.equal(await verifyPassword("wrong horse battery!", hash), false);
});

test("a malformed hash is rejected with an error", async () => {
  await assert.rejects(verifyPassword("correct horse battery", "nonsense"));
  await assert.rejects(verifyPassword("correct horse battery", "scrypt$99999999$8$3$a$b"));
});

test("checkAdminPassword enforces the length and control characters", () => {
  for (const bad of ["a".repeat(11), "a".repeat(1025), "", `${"a".repeat(12)}\n`]) {
    assert.throws(
      () => checkAdminPassword(bad, "password"),
      (error) =>
        error instanceof ServiceError && error.code === "invalid" && error.field === "password",
    );
  }
  checkAdminPassword("a".repeat(12), "password");
  checkAdminPassword("a".repeat(1024), "password");
});
