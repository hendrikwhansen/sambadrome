import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { DIFFICULT_VALUES } from "../difficult-values.ts";
import { Stack } from "./harness.ts";
import type { Case, Outcome } from "./smbctl-runner.ts";

// smbctl is given the difficult values directly, as by a web process that was taken over.

const stack = new Stack();
const base = renderSmbConf(emptyConfig());

before(async () => {
  await stack.up();
  const added = await stack.smbctl("first-pw-1\n", "user-add", "alice");
  assert.equal(added.code, 0, added.stderr);
});
after(() => stack.destroy());

/** Calls smbctl once for each case, in this order, and returns what happened each time. */
async function runCases(cases: readonly Case[]): Promise<Outcome[]> {
  const file = "/tmp/cases.json";
  const saved = await stack.sambaInput(JSON.stringify(cases), "sh", "-c", `cat > ${file}`);
  assert.equal(saved.code, 0, saved.stderr);
  const script = await readFile(join(import.meta.dirname, "smbctl-runner.ts"), "utf8");
  const node = ["node", "--input-type=module-typescript", "-", file];
  const result = await stack.sambaInput(script, ...node);
  assert.equal(result.code, 0, result.stderr);
  return JSON.parse(result.stdout);
}

type Field = "share" | "folder" | "comment" | "users" | "limit";

/**
 * Values that Node refuses and "smbctl apply" lets through. None of them can end the line or lead
 * out of /shares, and the test checks what Samba makes of them.
 */
const LOOSER: Readonly<Record<string, readonly Field[]>> = {
  "a line break at the end": ["folder", "users"], // only an empty line after the setting
  "a next-line character": ["folder", "comment"],
  "a line separator": ["folder", "comment"],
  "a paragraph separator": ["folder", "comment"],
  "an annotation character": ["folder", "comment"],
  "a space": ["users"], // two users
  "a space first": ["folder", "users"],
  "a space at the end": ["users"],
  "the name of root": ["users"], // root has no SMB password
  "129 letters": ["comment"],
  "255 letters": ["comment"],
  "256 letters": ["folder", "comment"],
  "128 letters of two bytes": ["folder"],
  "5,000 letters": ["folder", "comment"],
};

function candidate(field: Field, value: string): string {
  const values = { share: "New", folder: "new", comment: "Files", users: "alice", [field]: value };
  // No difficult value is a limit, so with these two lines every value is refused.
  const timeMachine =
    field === "limit"
      ? `   fruit:time machine = yes\n   fruit:time machine max size = ${value}\n`
      : "";
  return `${base}
[${values.share}]
   path = /shares/${values.folder}
   comment = ${values.comment}
   browseable = yes
   read only = yes
   valid users = ${values.users}
${timeMachine}`;
}

it("apply installs exactly the given lines, or refuses them and changes nothing", async () => {
  const wanted = DIFFICULT_VALUES.flatMap((given) => {
    const accepted: Record<Field, boolean> = {
      share: given.share,
      folder: given.folder,
      comment: given.comment !== false,
      users: given.user,
      limit: false,
    };
    return (["share", "folder", "comment", "users", "limit"] as const).map((field) => ({
      label: `${given.what} as ${field}`,
      passes: accepted[field] || (LOOSER[given.what]?.includes(field) ?? false),
      text: candidate(field, given.value),
    }));
  });
  const outcomes = await runCases(wanted.map(({ text }) => ({ args: ["apply"], stdin: text })));
  let installed = base;
  for (const [index, { label, passes, text }] of wanted.entries()) {
    const { code, stderr, smbConf, testparm } = outcomes[index] as Outcome;
    assert.equal(code, passes ? 0 : 2, `${label}: ${stderr}`);
    if (passes) installed = text;
    assert.equal(smbConf, installed, label);
    if (!passes) continue;
    // What Samba itself reads: one share, with only the settings that Sambadrome writes.
    const sections = testparm.split(/^\[.*\]$/m); // what is above [global], [global] and the share
    assert.equal(sections.length, 3, testparm);
    const settings = [...(sections[2] ?? "").matchAll(/^\t(.+?) = /gm)].map((match) => match[1]);
    assert.deepEqual(settings.sort(), ["comment", "path", "valid users"], testparm);
  }
});

/** A program argument cannot hold a NUL byte. */
const ARGUMENTS = DIFFICULT_VALUES.filter(({ value }) => !value.includes("\0"));

it("user-add takes only names, and share-mkdir only storages and folders inside them", async () => {
  const cases = ARGUMENTS.flatMap(({ value }): Case[] => [
    { args: ["user-add", value], stdin: "secret-pw-1\n" },
    { args: ["user-del", value], stdin: "" },
    { args: ["share-mkdir", "shares", value], stdin: "" },
    { args: ["share-mkdir", value, "x"], stdin: "" },
  ]);
  const outcomes = await runCases(cases);
  const start = outcomes.at(-1)?.accounts; // every user that was added is deleted again
  for (const [index, given] of ARGUMENTS.entries()) {
    const [added, deleted, made, stored] = outcomes.slice(4 * index) as [
      Outcome,
      Outcome,
      Outcome,
      Outcome,
    ];
    assert.equal(added.code, given.user ? 0 : 2, `user-add ${given.what}: ${added.stderr}`);
    assert.equal(added.accounts === start, !given.user, `user-add ${given.what}`);
    assert.equal(deleted.code, given.user ? 0 : 2, `user-del ${given.what}: ${deleted.stderr}`);
    assert.equal(deleted.accounts, start, `user-del ${given.what}`);
    assert.equal(made.code, given.folder ? 0 : 2, `share-mkdir ${given.what}: ${made.stderr}`);
    assert.equal(stored.code, 2, `share-mkdir in ${given.what}: ${stored.stderr}`);
  }
  const escaped = await stack.samba("sh", "-c", "ls -d /tmp/injected /a /etc/a /etc/etc");
  assert.equal(escaped.stdout, "");
});

it("user-passwd refuses what Samba cannot use, and keeps the old password", async () => {
  // Only the first line on stdin is the password.
  const passwords = DIFFICULT_VALUES.filter(({ value }) => !value.includes("\n"));
  const cases = passwords.map(
    ({ value }): Case => ({ args: ["user-passwd", "alice"], stdin: `${value}\n` }),
  );
  const outcomes = await runCases([{ args: ["user-enable", "alice"], stdin: "" }, ...cases]);
  for (const [index, given] of passwords.entries()) {
    const [before, after] = outcomes.slice(index) as [Outcome, Outcome];
    // smbctl counts bytes. Node also allows at most 127 characters.
    const passes = given.password || ["128 letters", "129 letters"].includes(given.what);
    assert.equal(after.code, passes ? 0 : 2, `${given.what}: ${after.stderr}`);
    assert.equal(after.accounts !== before.accounts, passes, given.what);
  }
});
