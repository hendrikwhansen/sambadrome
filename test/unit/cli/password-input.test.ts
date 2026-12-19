import assert from "node:assert/strict";
import { test } from "node:test";
import { firstLine } from "../../../src/cli/password-input.ts";
import { ServiceError } from "../../../src/errors.ts";

async function* chunks(...parts: (string | Buffer)[]): AsyncGenerator<Buffer> {
  for (const part of parts) yield Buffer.from(part);
}

test("takes the first of two lines", async () => {
  assert.equal(await firstLine(chunks("first\nsecond\n")), "first");
});

test("accepts input without a line break at the end", async () => {
  assert.equal(await firstLine(chunks("secret123")), "secret123");
});

test("removes a carriage return before the line break", async () => {
  assert.equal(await firstLine(chunks("secret123\r\n")), "secret123");
});

test("keeps spaces", async () => {
  assert.equal(await firstLine(chunks("  a b  \n")), "  a b  ");
});

test("joins a line that is split over chunks, also inside a multi-byte letter", async () => {
  const bytes = Buffer.from("pæss\nrest");
  assert.equal(await firstLine(chunks(bytes.subarray(0, 2), bytes.subarray(2))), "pæss");
  assert.equal(await firstLine(chunks("ab", "cd\n", "ef")), "abcd");
});

test("refuses empty input", async () => {
  for (const input of ["", "\n", "\r\n"]) {
    await assert.rejects(firstLine(chunks(input)), (error) => {
      assert.ok(error instanceof ServiceError);
      assert.match(error.message, /docker exec -it/);
      return true;
    });
  }
});

test("refuses invalid UTF-8", async () => {
  await assert.rejects(firstLine(chunks(Buffer.from([0xff, 0xfe, 0x0a]))), /not valid UTF-8/);
});
