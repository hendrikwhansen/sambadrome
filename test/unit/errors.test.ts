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

test("detailOf gives the originals of a failed step and a failed undo, the step first", () => {
  const error = new ServiceError("failed", "wrapped", {
    cause: new SmbctlError("plain step", 1, "step original"),
    undoCause: new SmbctlError("plain undo", 1, "undo original"),
  });
  assert.equal(detailOf(error), "step original\nundo original");
});

test("detailOf gives only the original that exists when one error was translated", () => {
  const onlyUndo = new ServiceError("failed", "wrapped", {
    cause: new Error("as it is"),
    undoCause: new SmbctlError("plain undo", 1, "undo original"),
  });
  assert.equal(detailOf(onlyUndo), "undo original");
  const onlyStep = new ServiceError("failed", "wrapped", {
    cause: new SmbctlError("plain step", 1, "step original"),
    undoCause: new Error("as it is"),
  });
  assert.equal(detailOf(onlyStep), "step original");
});

test("detailOf finds the undo original through an outer error, as deleteUser wraps it", () => {
  const inner = new ServiceError("failed", "wrapped", {
    cause: new SmbctlError("plain step", 1, "step original"),
    undoCause: new SmbctlError("plain undo", 1, "undo original"),
  });
  const outer = new ServiceError("failed", "could not be deleted completely", { cause: inner });
  assert.equal(detailOf(outer), "step original\nundo original");
});
