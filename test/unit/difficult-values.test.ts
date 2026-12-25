import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AuditLog } from "../../src/audit/audit-log.ts";
import { AdminStore } from "../../src/auth/admin-store.ts";
import { run } from "../../src/cli/run.ts";
import { FileLock } from "../../src/config/lock.ts";
import {
  type Config,
  commentSchema,
  configSchema,
  shareNameSchema,
  sharePathSchema,
  typedLimitSchema,
  userNameSchema,
} from "../../src/config/schema.ts";
import { checkPassword } from "../../src/samba/password.ts";
import { DIFFICULT_VALUES, type DifficultValue } from "../difficult-values.ts";
import { type Call, context, type TestContext } from "./samba/context.ts";
import { Browser, withWeb } from "./web.ts";

const root = join(import.meta.dirname, "..", "..");
const global = readFileSync(join(root, "rootfs/etc/samba/smb.conf"), "utf8");
const alice = { name: "alice", enabled: true, createdAt: "2026-12-18T10:00:00Z" };
const docs = {
  name: "Docs",
  path: "docs",
  comment: "Files",
  browseable: true,
  readOnly: false,
  access: [{ user: "alice", level: "rw" as const }],
};
const initial = (): Config => ({ version: 1, revision: 1, shares: [docs], users: [alice] });

/** smb.conf with the share Docs and perhaps one more, written out line by line. */
function expected(docsComment: string, added?: { name: string; folder: string; comment: string }) {
  const lines = [
    "[Docs]",
    "   path = /shares/docs",
    `   comment = ${docsComment}`,
    "   browseable = yes",
    "   read only = yes",
    "   valid users = alice",
    "   write list = alice",
  ];
  if (added) {
    lines.push("", `[${added.name}]`, `   path = /shares/${added.folder}`);
    if (added.comment !== "") lines.push(`   comment = ${added.comment}`);
    lines.push("   browseable = yes", "   read only = yes", "   valid users = shareowner");
  }
  return `${global}\n${lines.join("\n")}\n`;
}

/** One value in one field, in the web UI and on the command line. */
interface Attempt {
  field: string;
  accepted: boolean;
  /** The page with the form, the address it is sent to, and its fields. */
  web: [page: string, url: string, fields: Record<string, string>];
  argv: string[];
  /** What the command line reads as the password. */
  password?: string;
  /** Checks what smbctl was given. Only called when the value is accepted. */
  check: (calls: readonly Call[]) => void;
}

function attempts(given: DifficultValue): Attempt[] {
  const { value } = given;
  const comment = given.comment === false ? "" : given.comment;
  const applied = (text: string) => (calls: readonly Call[]) =>
    assert.equal(calls.find((call) => call.command === "apply")?.stdin, text);
  const sent = (command: string, name: string, password: string) => (calls: readonly Call[]) => {
    const { args, stdin } = calls.find((call) => call.command === command) as Call;
    assert.deepEqual({ args, stdin }, { args: [command, name], stdin: `${password}\n` });
  };
  /** A new share: the folder that is created, and the text for apply. */
  const addShare = (name: string, folder: string, text: string, stored = text) => ({
    web: ["/shares/_new", "/shares", { name, path: folder, comment: text }] as Attempt["web"],
    argv: ["share", "add", `--path=${folder}`, `--comment=${text}`, "--", name],
    check: (calls: readonly Call[]) => {
      const made = calls.find((call) => call.command === "share-mkdir");
      assert.deepEqual(made?.args, ["share-mkdir", "shares", folder]);
      applied(expected("Files", { name, folder, comment: stored }))(calls);
    },
  });
  const addUser = (name: string, password: string) => ({
    web: ["/users/_new", "/users", { name, password, repeat: password }] as Attempt["web"],
    argv: ["user", "add", "--", name],
    password,
    check: sent("user-add", name, password),
  });
  return [
    {
      field: "share name",
      accepted: given.share,
      ...addShare(value, "x", ""),
    },
    {
      field: "folder",
      accepted: given.folder,
      ...addShare("New", value, ""),
    },
    {
      field: "comment",
      accepted: given.comment !== false,
      ...addShare("New", "x", value, comment),
    },
    {
      field: "new comment",
      accepted: given.comment !== false,
      web: ["/shares/Docs/edit", "/shares/Docs/edit", { comment: value }],
      argv: ["share", "edit", "Docs", `--comment=${value}`],
      check: applied(expected(comment)),
    },
    {
      field: "limit",
      accepted: false,
      web: [
        "/shares/_new",
        "/shares",
        { name: "New", path: "x", timeMachine: "on", timeMachineGB: value },
      ],
      argv: ["share", "add", "--path=x", `--time-machine=${value}`, "--", "New"],
      check: () => assert.fail("no difficult value is a limit"),
    },
    {
      field: "new limit",
      accepted: false,
      web: ["/shares/Docs/edit", "/shares/Docs/edit", { timeMachine: "on", timeMachineGB: value }],
      argv: ["share", "edit", "Docs", `--time-machine=${value}`],
      check: () => assert.fail("no difficult value is a limit"),
    },
    { field: "user name", accepted: given.user, ...addUser(value, "secret-pw-1") },
    { field: "password", accepted: given.password, ...addUser("bob", value) },
    {
      field: "new password",
      accepted: given.password,
      web: ["/users/alice", "/users/alice/password", { password: value, repeat: value }],
      argv: ["user", "passwd", "alice"],
      password: value,
      check: sent("user-passwd", "alice", value),
    },
  ];
}

/** Commands that look up a name or an access level. None of the values is one that exists. */
const lookups = (value: string): string[][] => [
  ["user", "passwd", "--", value],
  ["user", "enable", "--", value],
  ["user", "disable", "--", value],
  ["user", "del", "--", value],
  ["share", "edit", "--comment=x", "--", value],
  ["share", "del", "--", value],
  ["access", "grant", "--", value, "alice", "r"],
  ["access", "grant", "--", "Docs", value, "r"],
  ["access", "grant", "--", "Docs", "alice", value],
  ["access", "revoke", "--", value, "alice"],
  ["access", "revoke", "--", "Docs", value],
];

/** The calls that change something. The dashboard and the pages may ask for the status. */
const changes = (service: TestContext) => service.calls.filter((call) => call.command !== "status");

async function assertRefused(service: TestContext): Promise<void> {
  assert.deepEqual(changes(service), []);
  assert.deepEqual(await service.store.load(), initial());
}

/** Runs one command and returns its exit code and what it wrote to stderr. */
async function cli(service: TestContext, argv: string[], password: string) {
  const errors: string[] = [];
  const code = await run(argv, {
    admin: new AdminStore(service.dir, service.lock),
    audit: new AuditLog({
      dir: service.dir,
      lock: new FileLock(service.dir, 10_000, "audit"),
      maxBytes: 1024 * 1024,
    }),
    service,
    readPassword: async () => password,
    stdout: () => {},
    stderr: (text) => errors.push(text),
  });
  return { code, errors: errors.join("\n") };
}

describe("difficult values", () => {
  for (const given of DIFFICULT_VALUES) {
    it(`the schemas: ${given.what}`, () => {
      const { value } = given;
      assert.equal(userNameSchema.safeParse(value).success, given.user, "user name");
      assert.equal(shareNameSchema.safeParse(value).success, given.share, "share name");
      assert.equal(sharePathSchema.safeParse(value).success, given.folder, "folder");
      assert.equal(typedLimitSchema.safeParse(value).success, false, "typed limit");
      const comment = commentSchema.safeParse(value);
      assert.equal(comment.success ? comment.data : false, given.comment, "comment");
      if (given.password) checkPassword(value);
      else assert.throws(() => checkPassword(value), "password");

      const config = (change: (config: Config) => void): boolean => {
        const copy = structuredClone(initial());
        change(copy);
        return configSchema.safeParse(copy).success;
      };
      const share = (fields: object) =>
        config((c) => c.shares.push({ ...docs, name: "New", ...fields }));
      assert.equal(share({ name: value }), given.share, "share name in config.json");
      assert.equal(share({ path: value }), given.folder, "folder in config.json");
      assert.equal(share({ comment: value }), given.comment !== false, "comment in config.json");
      // With the folder of the other share, it would be refused for the folder.
      assert.equal(share({ path: "new", timeMachineGB: value }), false, "limit in config.json");
      const user = config((c) => c.users.push({ ...alice, name: value }));
      assert.equal(user, given.user, "user name in config.json");
      const access = config((c) => c.shares[0]?.access.push({ user: value, level: "r" }));
      assert.equal(access, false, "a user without an account in config.json");
    });
  }

  // One server for every value, because a login takes a while.
  it("the web UI", async () => {
    await withWeb(async ({ app, service }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const reset = async () => {
        service.calls.length = 0;
        await service.store.save(initial());
      };
      for (const given of DIFFICULT_VALUES) {
        for (const { field, accepted, web, check } of attempts(given)) {
          const [form, url, fields] = web;
          await reset();
          await browser.get(form);
          const page = await browser.post(url, fields);
          assert.equal(page.status, accepted ? 303 : 422, `${given.what} as ${field}`);
          if (accepted) check(service.calls);
          else await assertRefused(service);
        }

        // Names in addresses and in the access list are only looked up.
        await reset();
        await browser.get("/shares/Docs");
        const name = encodeURIComponent(given.value);
        for (const [url, fields, statuses] of [
          [`/users/${name}/disable`, {}, [404, 400]], // 400 when it is too long for an address
          [`/users/${name}/enable`, {}, [404, 400]],
          [`/users/${name}/delete`, {}, [404, 400]],
          [`/users/${name}/password`, { password: "pw-1", repeat: "pw-1" }, [404, 400]],
          [`/shares/${name}/edit`, { comment: "x" }, [404, 400]],
          [`/shares/${name}/delete`, {}, [404, 400]],
          ["/shares/Docs/access", { user: given.value, level: "r" }, [404]],
          ["/shares/Docs/access/remove", { user: given.value }, [404]],
          ["/shares/Docs/access", { user: "alice", level: given.value }, [422]],
        ] as [string, Record<string, string>, number[]][]) {
          const page = await browser.post(url, fields);
          assert.ok(statuses.includes(page.status), `${given.what}: ${page.status} for ${url}`);
        }
        await assertRefused(service);
      }
    });
  });

  it("the storage of the form, with two storages", async () => {
    await withWeb(async ({ app, service, dir }) => {
      service.storages = [...service.storages, { name: "media", dir: join(dir, "media") }];
      const browser = new Browser(app);
      await browser.logIn();
      await service.store.save(initial());
      await browser.get("/shares/_new");
      for (const given of DIFFICULT_VALUES) {
        const page = await browser.post("/shares", { name: "New", storage: given.value });
        assert.equal(page.status, 422, given.what);
      }
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await service.store.load(), initial());
    });
  });

  it("--storage, with two storages", async () => {
    const service = await context(initial());
    try {
      service.storages = [...service.storages, { name: "media", dir: join(service.dir, "media") }];
      for (const given of DIFFICULT_VALUES) {
        const argv = ["share", "add", `--storage=${given.value}`, "--", "New"];
        const { code, errors } = await cli(service, argv, "");
        assert.equal(code, 1, `${given.what}: ${errors}`);
      }
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await service.store.load(), initial());
    } finally {
      await service.cleanup();
    }
  });

  for (const given of DIFFICULT_VALUES) {
    it(`the command line: ${given.what}`, async () => {
      for (const { field, accepted, argv, password = "", check } of attempts(given)) {
        const service = await context(initial());
        try {
          service.output("share-mkdir", "created 1000:1000 775 ok\n");
          const { code, errors } = await cli(service, argv, password);
          assert.equal(code, accepted ? 0 : 1, `${field}: ${errors}`);
          if (accepted) check(service.calls);
          else await assertRefused(service);
        } finally {
          await service.cleanup();
        }
      }
      const service = await context(initial());
      try {
        for (const argv of lookups(given.value)) {
          const { code, errors } = await cli(service, argv, "secret-pw-1");
          assert.equal(code, 1, `${argv.join(" ")}: ${errors}`);
        }
        await assertRefused(service);
      } finally {
        await service.cleanup();
      }
    });
  }
});

/**
 * TypeScript with every comment and string blanked out, except a string that is only "shell", which
 * can be the name of a property. It does not know regular expressions: one with a quote would
 * confuse it.
 */
function withoutText(code: string): string {
  const text =
    /\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;
  return code.replace(text, (found) => (/^(["'])shell\1$/.test(found) ? found : " "));
}

/** The word shell anywhere in the code, so also in the shorthand { shell }. */
const SHELL = /\bshell\b/;

describe("the code in src/", () => {
  it("finds shell as a property, but not as a word in text", () => {
    for (const code of [
      "{ shell: true }",
      '{ "shell": true }',
      "{ shell }",
      "{ encoding, shell }",
      "{ shell, encoding }",
      "{\n  encoding,\n  // why\n  shell\n}",
      "options.shell = true",
      '"a" + run({ shell }) + "b"',
    ]) {
      assert.match(withoutText(code), SHELL, code);
    }
    for (const code of [
      "// without a shell",
      "/* never { shell },\n   shell: true */",
      'fail("no shell here")',
      "'shell: true'",
      "`{ shell }`",
      "const shellfish = 1",
    ]) {
      assert.doesNotMatch(withoutText(code), SHELL, code);
    }
  });

  it("starts programs in one place, without a shell", () => {
    const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .map((file) => file.replaceAll("\\", "/"));
    const read = (file: string) => readFileSync(join(root, "src", file), "utf8");
    assert.deepEqual(
      files.filter((file) => read(file).includes("child_process")),
      ["samba/smbctl.ts"],
    );
    const code = read("samba/smbctl.ts");
    assert.deepEqual(
      code.split("\n").filter((line) => line.includes("child_process")),
      ['import { execFile } from "node:child_process";'],
    );
    assert.match(withoutText(code), /\bexecFile\(/); // the code itself is still there
    assert.doesNotMatch(withoutText(code), SHELL);
  });
});
