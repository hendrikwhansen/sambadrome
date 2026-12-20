import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AdminStore } from "../../../src/auth/admin-store.ts";
import { SetupMode } from "../../../src/auth/setup-mode.ts";
import { FileLock } from "../../../src/config/lock.ts";

const PASSWORD = "correct horse battery";
const TOKEN_LINE = /^posh-samba: setup token: ([0-9a-f]{32})$/;

let dir: string;
let admin: AdminStore;
let lines: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "posh-samba-setup-"));
  admin = new AdminStore(dir, new FileLock(dir));
  lines = [];
});

afterEach(() => rm(dir, { recursive: true, force: true }));

function create(url?: string): SetupMode {
  return new SetupMode({ admin, log: (line) => lines.push(line), url });
}

function tokens(): string[] {
  return lines.flatMap((line) => TOKEN_LINE.exec(line)?.[1] ?? []);
}

describe("SetupMode", () => {
  it("logs one token, also after several checks, and a new one for a new instance", async () => {
    const setup = create();
    for (let i = 0; i < 3; i++) assert.equal(await setup.check(), undefined);
    assert.equal(tokens().length, 1);
    const other = create();
    await other.check();
    assert.equal(tokens().length, 2);
    assert.notEqual(tokens()[0], tokens()[1]);
  });

  it("logs the setup address, with or without a URL", async () => {
    await create("http://192.168.1.10:8445").check();
    assert.ok(lines.some((line) => line.includes("http://192.168.1.10:8445/setup")));
    lines = [];
    await create().check();
    assert.ok(lines.some((line) => line.includes("http://<server>:8445/setup")));
  });

  it("refuses a wrong, empty or shortened token", async () => {
    const setup = create();
    await setup.check();
    const [token = ""] = tokens();
    for (const wrong of ["", "0".repeat(32), token.slice(0, 31), `${token}0`]) {
      assert.equal(await setup.claim(wrong, PASSWORD), undefined);
    }
    assert.equal(await admin.load(), undefined);
  });

  it("accepts the right token once, also with spaces around it", async () => {
    const setup = create();
    await setup.check();
    const [token = ""] = tokens();
    assert.ok(await setup.claim(`  ${token} \n`, PASSWORD));
    assert.ok(await admin.load());
    await assert.rejects(setup.claim(token, PASSWORD), { code: "conflict" });
    assert.ok(await setup.check());
  });

  it("makes a new token after remove, and the old one stops working", async () => {
    const setup = create();
    await setup.check();
    await setup.claim(tokens()[0] ?? "", PASSWORD);
    await setup.check();
    await admin.remove();
    await setup.check();
    assert.equal(tokens().length, 2);
    assert.equal(await setup.claim(tokens()[0] ?? "", PASSWORD), undefined);
    assert.ok(await setup.claim(tokens()[1] ?? "", PASSWORD));
  });

  it("gives no token for a file that cannot be used, and logs the problem once", async () => {
    const setup = create();
    await setup.check();
    const [old = ""] = tokens();
    await writeFile(join(dir, "admin.json"), "{");
    for (let i = 0; i < 3; i++) await assert.rejects(setup.check());
    await assert.rejects(setup.claim(old, PASSWORD));
    assert.equal(tokens().length, 1);
    assert.equal(lines.filter((line) => line.startsWith("posh-samba: error:")).length, 1);
    await rm(join(dir, "admin.json"));
    assert.equal(await setup.claim(old, PASSWORD), undefined);
    assert.equal(tokens().length, 2);
    assert.deepEqual(
      (await readdir(dir)).filter((name) => name === "admin.json"),
      [],
    );
  });

  it("does not log a second token when a check that read the file before a claim ends after it", async () => {
    const setup = create();
    await setup.check();
    const [token = ""] = tokens();
    let created: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      created = resolve;
    });
    const load = admin.load.bind(admin);
    const create_ = admin.create.bind(admin);
    let first = true;
    admin.load = async () => {
      const result = await load();
      if (first) {
        first = false;
        // Returns only after the claim has finished, or after a while if the claim waits for us.
        await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 300))]);
      }
      return result;
    };
    admin.create = async (password) => {
      const result = await create_(password);
      created();
      return result;
    };
    const check = setup.check();
    const claim = setup.claim(token, PASSWORD);
    await check;
    assert.ok(await claim);
    assert.equal(tokens().length, 1);
  });
});
