import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Browser, type Page, Stack, waitFor } from "./harness.ts";

// These tests check the status and the audit log against the real container. They build on each
// other, and the last one stops smbd.

const stack = new Stack();
const browser = new Browser(stack);

const passwords = { admin: "admin first pw+1", alice: "alice-first-pw1" };
let token = "";

const cli = (stdin: string, ...args: string[]) => stack.sambaInput(stdin, "sambadrome", ...args);

/** The page as the administrator reads it. */
function text(page: Page): string {
  const main = /<main[\s\S]*<\/main>/.exec(page.body)?.[0] ?? page.body;
  return main
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#39;", "'")
    .replace(/\s+/g, " ");
}

before(async () => {
  await stack.up();
  token = /setup token: ([0-9a-f]{32})/.exec(await stack.logs())?.[1] ?? "";
  assert.ok(token, "setup token in the log");
  await browser.get("/setup");
  const done = await browser.post("/setup", {
    token,
    password: passwords.admin,
    repeat: passwords.admin,
  });
  assert.equal(done.status, 303, "setup");
  const user = await cli(`${passwords.alice}\n`, "user", "add", "alice");
  assert.equal(user.code, 0, user.stderr);
  const share = await cli("", "share", "add", "data");
  assert.equal(share.code, 0, share.stderr);
  const grant = await cli("", "access", "grant", "data", "alice", "rw");
  assert.equal(grant.code, 0, grant.stderr);
});
after(() => stack.destroy());

describe("status and audit log", () => {
  it("shows a connected client on the dashboard and in sambadrome status", async () => {
    const client = await stack.connect("data", `alice%${passwords.alice}`);
    try {
      const dashboard = text(await browser.get("/"));
      assert.match(dashboard, / Running Samba \d/);
      assert.match(dashboard, /alice/);
      assert.match(dashboard, /data/);
      const status = text(await browser.get("/status"));
      assert.match(status, / Running Samba \d/);
      assert.match(status, /alice/);
      assert.match(status, /data/);

      const result = await cli("", "status");
      assert.equal(result.code, 0, result.stderr);
      assert.match(
        result.stdout,
        /^alice\s+\S+\s+SMB3_\d+\s+\S+\s+data\s+\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/m,
        result.stdout,
      );
    } finally {
      client.close();
    }
  });

  it("shows a client without encryption as off and an encrypting client as not off", async () => {
    const encryptionOf = async (): Promise<string | undefined> => {
      const result = await cli("", "status");
      assert.equal(result.code, 0, result.stderr);
      return /^alice\s+\S+\s+SMB3_\d+\s+(\S+)\s+data\s/m.exec(result.stdout)?.[1];
    };
    const plain = await stack.connect("data", `alice%${passwords.alice}`);
    try {
      assert.equal(await encryptionOf(), "off");
    } finally {
      plain.close();
    }
    await waitFor("the plain client to be gone", async () => (await encryptionOf()) === undefined);
    const encrypted = await stack.connect(
      "data",
      `alice%${passwords.alice}`,
      "--client-protection=encrypt",
    );
    try {
      const shown = await encryptionOf();
      assert.ok(shown !== undefined && shown !== "off", `encryption shown as ${shown}`);
    } finally {
      encrypted.close();
    }
    await waitFor(
      "the encrypting client to be gone",
      async () => (await encryptionOf()) === undefined,
    );
  });

  it("shows a change made with the CLI on the audit log page", async () => {
    const added = await cli("", "share", "add", "audited");
    assert.equal(added.code, 0, added.stderr);
    const page = await browser.get("/audit?action=share.add&target=audited");
    assert.equal(page.status, 200);
    const shown = text(page);
    assert.match(shown, /audited/);
    assert.match(shown, /command line/);

    const setup = await browser.get("/audit?action=setup");
    assert.equal(setup.status, 200);
    assert.match(text(setup), /\(1 entries\)/);
    const rows = setup.body.match(/<tr><th scope="row"[\s\S]*?<\/tr>/g) ?? [];
    assert.equal(rows.length, 1, setup.body);
    assert.match(
      rows[0] ?? "",
      /<td class="mono">setup<\/td>[\s\S]*<span class="tag ok">OK<\/span>/,
    );
  });

  it("writes the audit log as webui, readable for PGID", async () => {
    const audit = await stack.samba("stat", "-c", "%a:%u:%g", "/data/config/audit.log");
    const config = await stack.samba("stat", "-c", "%u:%g", "/data/config/config.json");
    assert.equal(audit.code, 0, audit.stderr);
    assert.equal(audit.stdout.trim(), `640:${config.stdout.trim()}`);
  });

  it("never writes a password or the setup token", async () => {
    const file = (await stack.samba("cat", "/data/config/audit.log")).stdout;
    assert.ok(file.length > 0);
    const logs = await stack.logs();
    for (const secret of [passwords.admin, passwords.alice, token]) {
      assert.equal(file.includes(secret), false, "audit.log");
    }
    for (const secret of [passwords.admin, passwords.alice]) {
      assert.equal(logs.includes(secret), false, "container log");
    }
    for (const line of logs.split("\n").filter((line) => line.includes(token))) {
      assert.ok(line.includes("setup token:"), line);
    }
  });

  it("shows times in the container's time zone", async () => {
    const script =
      "import { localTime } from '/app/src/time.ts'; console.log(localTime(new Date('2026-12-21T13:03:05Z')))";
    const result = await stack.samba(
      "env",
      "TZ=Europe/Copenhagen",
      "node",
      "--input-type=module",
      "-e",
      script,
    );
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout.trim(), "2026-12-21 14:03:05");
  });

  it("says so when smbd is not running", async () => {
    try {
      const stop = await stack.samba("s6-svc", "-d", "/run/service/smbd");
      assert.equal(stop.code, 0, stop.stderr);
      await waitFor(
        "smbd to stop",
        async () => (await stack.samba("pgrep", "-x", "smbd")).code !== 0,
      );

      const status = text(await browser.get("/status"));
      assert.match(status, /Samba is not running\./);
      const dashboard = await browser.get("/");
      assert.equal(dashboard.status, 200);
      assert.match(text(dashboard), /Samba is not running\./);
      const result = await cli("", "status");
      assert.equal(result.code, 1);
      assert.match(result.stderr, /smbd is not running/);
    } finally {
      await stack.samba("s6-svc", "-u", "/run/service/smbd");
      await waitFor(
        "smbd to start",
        async () => (await stack.samba("smbcontrol", "smbd", "ping")).code === 0,
      );
    }
  });
});
