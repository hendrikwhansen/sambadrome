import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { localTime } from "../../src/time.ts";

const original = process.env.TZ;
afterEach(() => {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
});

test("localTime follows TZ", () => {
  const date = new Date("2026-12-21T13:03:05.123Z");
  process.env.TZ = "UTC";
  assert.equal(localTime(date), "2026-12-21 13:03:05");
  process.env.TZ = "Europe/Copenhagen";
  assert.equal(localTime(date), "2026-12-21 14:03:05");
});

test("localTime pads month and day", () => {
  process.env.TZ = "UTC";
  assert.equal(localTime(new Date("2026-01-02T03:04:05Z")), "2026-01-02 03:04:05");
});
