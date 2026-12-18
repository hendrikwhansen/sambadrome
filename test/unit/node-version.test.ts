import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..", "..");
const nvmrc = readFileSync(join(root, ".nvmrc"), "utf8").trim();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  engines?: { node?: string };
};

test(".nvmrc holds a bare Node major", () => {
  assert.match(nvmrc, /^\d+$/);
});

test("engines.node in package.json matches .nvmrc", () => {
  const major = Number(nvmrc);
  assert.equal(pkg.engines?.node, `>=${major} <${major + 1}`);
});

test("the running Node has the major from .nvmrc", () => {
  const major = Number(nvmrc);
  const running = Number(process.versions.node.split(".")[0]);
  assert.equal(
    running,
    major,
    `Running Node ${process.versions.node}, but .nvmrc wants ${major}. Switch with "nvm use".`,
  );
});
