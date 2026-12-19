import assert from "node:assert/strict";
import { test } from "node:test";
import { ServiceError } from "../../../src/errors.ts";
import { checkPassword } from "../../../src/samba/password.ts";

function refused(password: string): ServiceError {
  try {
    checkPassword(password);
  } catch (error) {
    assert.ok(error instanceof ServiceError);
    assert.equal(error.code, "invalid");
    assert.equal(error.field, "password");
    assert.ok(!error.message.includes(password) || password === "");
    return error;
  }
  throw new assert.AssertionError({ message: "expected the password to be refused" });
}

test("an empty password is refused", () => {
  refused("");
});

test("7 characters are short and 8 are not", () => {
  assert.deepEqual(checkPassword("abcdefg"), { short: true });
  assert.deepEqual(checkPassword("abcdefgh"), { short: false });
});

test("length is counted in characters, not bytes", () => {
  assert.deepEqual(checkPassword("æøåæøåæ"), { short: true });
});

test("127 characters are accepted and 128 refused", () => {
  assert.deepEqual(checkPassword("a".repeat(127)), { short: false });
  refused("a".repeat(128));
});

test("more than 254 bytes are refused", () => {
  refused("€".repeat(85));
  assert.deepEqual(checkPassword("€".repeat(84)), { short: false });
});

test("control characters are refused", () => {
  refused("secret\npassword");
  refused("secret\tpassword");
  refused("secret\u2028password");
});

test("no message contains the password", () => {
  for (const password of ["a".repeat(200), "bad\nsecret"]) {
    assert.ok(!refused(password).message.includes(password));
  }
});
