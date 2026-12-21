import assert from "node:assert/strict";
import { test } from "node:test";
import { detailOf, ServiceError } from "../../src/errors.ts";
import { SmbctlError } from "../../src/samba/smbctl.ts";

test("detailOf returns the original of a translated SmbctlError", () => {
  assert.equal(detailOf(new SmbctlError("plain", 1, "original")), "original");
});

test("detailOf finds the original through the cause", () => {
  const error = new ServiceError("failed", "wrapped", {
    cause: new SmbctlError("plain", 1, "original"),
  });
  assert.equal(detailOf(error), "original");
});

test("detailOf returns undefined when there is nothing translated", () => {
  assert.equal(detailOf(new SmbctlError("as it is", 1)), undefined);
  assert.equal(detailOf(new Error("plain")), undefined);
  assert.equal(detailOf("text"), undefined);
});
