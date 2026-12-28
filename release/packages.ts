/**
 * Reads which packages an image has, and compares them, for the release notes and the daily
 * update. The workflows run it without "npm ci", so it uses nothing but Node.js and Docker.
 *
 *   node release/packages.ts changes <old image> <new image>
 *     prints a Markdown table of the packages that differ on amd64 or arm64, or nothing.
 *   node release/packages.ts names <package-lock.json>
 *     prints the names of the production packages, one on each line.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The versions of each package. An npm package can be there in more than one version. */
export type Packages = Map<string, string>;

export type Change = { name: string; before: string; after: string };

const architectures = ["amd64", "arm64"];

function add(packages: Map<string, Set<string>>, name: string, version: string): void {
  packages.set(name, (packages.get(name) ?? new Set()).add(version));
}

function joined(packages: Map<string, Set<string>>): Packages {
  return new Map([...packages].map(([name, versions]) => [name, [...versions].sort().join(", ")]));
}

/** Reads /lib/apk/db/installed: one block of lines for each package, with an empty line between. */
export function readAlpinePackages(installed: string): Packages {
  const packages = new Map<string, Set<string>>();
  for (const block of installed.split("\n\n")) {
    const name = /^P:(.+)$/m.exec(block)?.[1];
    const version = /^V:(.+)$/m.exec(block)?.[1];
    if (name !== undefined && version !== undefined) add(packages, `${name} (Alpine)`, version);
  }
  return joined(packages);
}

type Lock = { packages: Record<string, { version?: string; dev?: boolean }> };

/** The production packages in a package-lock.json, each with its path and version. */
function productionPackages(lock: string): [path: string, version: string][] {
  return Object.entries((JSON.parse(lock) as Lock).packages).flatMap(([path, entry]) =>
    path === "" || entry.dev === true || entry.version === undefined ? [] : [[path, entry.version]],
  );
}

const nameOf = (path: string): string => path.replace(/^.*node_modules\//, "");

/** Reads the production packages from package-lock.json, or from the one in node_modules. */
export function readNpmPackages(lock: string): Packages {
  const packages = new Map<string, Set<string>>();
  for (const [path, version] of productionPackages(lock)) {
    add(packages, `${nameOf(path)} (npm)`, version);
  }
  return joined(packages);
}

/** The names of the production packages in package-lock.json, for "npm update". */
export function productionNames(lock: string): string[] {
  return [...new Set(productionPackages(lock).map(([path]) => nameOf(path)))].sort();
}

/** The packages that were added, removed or have another version, by name. */
export function changesBetween(before: Packages, after: Packages): Change[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .map((name) => ({ name, before: before.get(name) ?? "–", after: after.get(name) ?? "–" }))
    .filter((change) => change.before !== change.after);
}

/** A Markdown table, or "" without changes. A change on one architecture only says so. */
export function changesTable(changes: Record<string, Change[]>): string {
  const rows = new Map<string, string[]>();
  for (const [architecture, list] of Object.entries(changes)) {
    for (const { name, before, after } of list) {
      const row = `${name} | ${before} | ${after}`;
      rows.set(row, [...(rows.get(row) ?? []), architecture]);
    }
  }
  if (rows.size === 0) return "";
  const lines = [...rows].map(([row, found]) =>
    found.length === Object.keys(changes).length
      ? `| ${row} |`
      : `| ${row.replace(" | ", `, only ${found.join(", ")} | `)} |`,
  );
  return ["| Package | Before | Now |", "|---|---|---|", ...lines.sort(), ""].join("\n");
}

function docker(...args: string[]): string {
  return execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

/** Copies the two lists out of an image. The container is created, but never started. */
function readImage(image: string, architecture: string): Packages {
  const folder = mkdtempSync(join(tmpdir(), "sambadrome-packages-"));
  const container = docker("create", "--platform", `linux/${architecture}`, image);
  try {
    const [apk, npm] = [join(folder, "installed"), join(folder, "package-lock.json")];
    docker("cp", `${container}:/lib/apk/db/installed`, apk);
    docker("cp", `${container}:/app/node_modules/.package-lock.json`, npm);
    const lists = [
      readAlpinePackages(readFileSync(apk, "utf8")),
      readNpmPackages(readFileSync(npm, "utf8")),
    ];
    // Two empty lists are the same, and then the daily update would never find a change.
    if (lists.some((list) => list.size === 0)) throw new Error(`No packages found in ${image}`);
    return new Map(lists.flatMap((list) => [...list]));
  } finally {
    docker("rm", container);
    rmSync(folder, { recursive: true });
  }
}

function changes(before: string, after: string): string {
  return changesTable(
    Object.fromEntries(
      architectures.map((architecture) => [
        architecture,
        changesBetween(readImage(before, architecture), readImage(after, architecture)),
      ]),
    ),
  );
}

function run([command, first, second]: string[]): string | undefined {
  if (command === "names" && first !== undefined) {
    return productionNames(readFileSync(first, "utf8"))
      .map((name) => `${name}\n`)
      .join("");
  }
  if (command === "changes" && first !== undefined && second !== undefined) {
    return changes(first, second);
  }
  return undefined;
}

if (import.meta.main) {
  const output = run(process.argv.slice(2));
  if (output === undefined) {
    console.error("Usage: see the top of release/packages.ts");
    process.exitCode = 2;
  } else {
    process.stdout.write(output);
  }
}
