import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changesBetween,
  changesTable,
  productionNames,
  readAlpinePackages,
  readNpmPackages,
} from "../../../release/packages.ts";

/** A package-lock.json with these packages, by path. "dev" marks a development tool. */
function lock(packages: Record<string, { version: string; dev?: boolean }>): string {
  return JSON.stringify({ packages: { "": { version: "0.0.0" }, ...packages } });
}

test("the Alpine packages are read from apk's database", () => {
  const installed = "C:Q1a=\nP:samba-server\nV:4.23.15-r0\nA:x86_64\n\nP:musl\nV:1.2.6-r1\n\n";
  assert.deepEqual(
    [...readAlpinePackages(installed)],
    [
      ["samba-server (Alpine)", "4.23.15-r0"],
      ["musl (Alpine)", "1.2.6-r1"],
    ],
  );
});

test("the npm packages are read without the development tools, with every version", () => {
  const packages = readNpmPackages(
    lock({
      "node_modules/zod": { version: "4.6.7" },
      "node_modules/@fastify/error": { version: "5.0.0" },
      "node_modules/fastify/node_modules/@fastify/error": { version: "4.1.0" },
      "node_modules/typescript": { version: "7.1.2", dev: true },
    }),
  );
  assert.deepEqual(
    [...packages],
    [
      ["zod (npm)", "4.6.7"],
      ["@fastify/error (npm)", "4.1.0, 5.0.0"],
    ],
  );
});

test("changes are packages that were added, removed or have another version", () => {
  const before = new Map([
    ["same", "1"],
    ["other", "1"],
    ["removed", "1"],
  ]);
  const after = new Map([
    ["same", "1"],
    ["other", "2"],
    ["added", "1"],
  ]);
  assert.deepEqual(changesBetween(before, after), [
    { name: "added", before: "–", after: "1" },
    { name: "other", before: "1", after: "2" },
    { name: "removed", before: "1", after: "–" },
  ]);
  assert.deepEqual(changesBetween(before, before), []);
});

test("the table says when a change is on one architecture only", () => {
  const both = { name: "a", before: "1", after: "2" };
  const one = { name: "b", before: "1", after: "2" };
  assert.equal(
    changesTable({ amd64: [both], arm64: [both, one] }),
    "| Package | Before | Now |\n|---|---|---|\n| a | 1 | 2 |\n| b, only arm64 | 1 | 2 |\n",
  );
  assert.equal(changesTable({ amd64: [], arm64: [] }), "");
});

test("the names of the production packages, each once", () => {
  const names = productionNames(
    lock({
      "node_modules/zod": { version: "4.6.7" },
      "node_modules/@fastify/error": { version: "5.0.0" },
      "node_modules/fastify/node_modules/@fastify/error": { version: "4.1.0" },
      "node_modules/typescript": { version: "7.1.2", dev: true },
    }),
  );
  assert.deepEqual(names, ["@fastify/error", "zod"]);
});
