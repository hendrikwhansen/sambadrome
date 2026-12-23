import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Browser, type OpenClient, Stack, waitFor } from "./harness.ts";

// These tests use the web UI over HTTP, like a browser, against the real container. They build on
// each other: every test starts from where the one before it ended.

const stack = new Stack();

const passwords = {
  admin: "admin first pw+1",
  changed: "admin second pw+2",
  alice: "alice-first-pw1",
};
/** Every password used in this file, to check that none of them was written down. */
const used = new Set(Object.values(passwords));
for (let i = 0; i < 10; i++) used.add(`wrong password ${i}`);
/** Logs of containers that were stopped, kept so that they are searched too. */
const oldLogs: string[] = [];

before(() => stack.up());
after(() => stack.destroy());

/** All setup tokens in the log, oldest first. */
async function tokens(): Promise<string[]> {
  const log = await stack.logs();
  return [...log.matchAll(/sambadrome: setup token: ([0-9a-f]{32})/g)].map((m) => m[1] as string);
}

/** Waits for a token that is newer than `count` tokens and returns it. */
async function newToken(count: number): Promise<string> {
  await waitFor("a new setup token", async () => (await tokens()).length > count, 10);
  return (await tokens()).at(-1) as string;
}

const owner = async (file: string) =>
  (await stack.samba("stat", "-c", "%u:%g %a", `/data/config/${file}`)).stdout.trim();

const fileExists = async (file: string) =>
  (await stack.samba("test", "-e", `/data/config/${file}`)).code === 0;

const sessionKey = async () =>
  (await stack.samba("od", "-An", "-tx1", "/data/config/session.key")).stdout;

async function cli(stdin: string, ...args: string[]): Promise<void> {
  const result = await stack.sambaInput(stdin ? `${stdin}\n` : "", "sambadrome", ...args);
  assert.equal(result.code, 0, `sambadrome ${args.join(" ")}: ${result.stderr}`);
}

/** Logs a new browser in with the password. */
async function loggedIn(password: string): Promise<Browser> {
  const browser = new Browser(stack);
  await browser.get("/login");
  const page = await browser.post("/login", { password });
  assert.equal(page.status, 303, `login: ${page.status}`);
  assert.equal(page.location, "/");
  return browser;
}

describe("the web UI", () => {
  const first = new Browser(stack);
  let second: Browser;
  let client: OpenClient | undefined;

  it("starts in setup mode and sets the admin password with the token from the log", async () => {
    const page = await first.get("/");
    assert.equal(page.status, 303);
    assert.equal(page.location, "/setup");

    const log = await stack.logs();
    assert.match(log, /http:\/\/samba:8080\/setup/);
    const [token] = await tokens();
    assert.ok(token, "no setup token in the log");

    await first.get("/setup");
    const wrong = await first.post("/setup", {
      token: "0".repeat(32),
      password: passwords.admin,
      repeat: passwords.admin,
    });
    assert.equal(wrong.status, 401);
    const noCsrf = await first.post("/setup", {
      _csrf: "",
      token,
      password: passwords.admin,
      repeat: passwords.admin,
    });
    assert.equal(noCsrf.status, 403);
    assert.equal(await fileExists("admin.json"), false);

    await first.get("/setup");
    const done = await first.post("/setup", {
      token,
      password: passwords.admin,
      repeat: passwords.admin,
    });
    assert.equal(done.status, 303);
    assert.equal(done.location, "/");
    const dashboard = await first.get("/");
    assert.equal(dashboard.status, 200);
    assert.match(dashboard.body, /id="fig-shares"[\s\S]*?<b>0<\/b>/);

    const other = await new Browser(stack).get("/setup");
    assert.equal(other.status, 303);
    assert.equal(other.location, "/login");
    assert.equal(await owner("admin.json"), "64000:100 600");
    assert.equal(await owner("session.key"), "64000:100 600");
  });

  it("sends a browser that is not logged in to the login page", async () => {
    const stranger = new Browser(stack);
    for (const path of ["/", "/shares", "/users", "/account", "/no-such-page"]) {
      const page = await stranger.get(path);
      assert.equal(page.status, 303, path);
      assert.equal(page.location, "/login", path);
    }
  });

  it("refuses forms without a valid CSRF token", async () => {
    await first.get("/account");
    assert.equal((await first.post("/logout", { _csrf: "" })).status, 403);
    assert.equal((await first.post("/logout", { _csrf: "wrong" })).status, 403);
    const change = { _csrf: "", current: passwords.admin };
    assert.equal(
      (
        await first.post("/account", {
          ...change,
          password: passwords.changed,
          repeat: passwords.changed,
        })
      ).status,
      403,
    );
    assert.equal((await first.get("/")).status, 200, "still logged in");
  });

  it("keeps the login over a restart and over down and up", async () => {
    const count = (await tokens()).length;
    await stack.restart();
    assert.equal((await first.get("/")).status, 200);
    assert.equal(
      (await tokens()).length,
      count,
      "a second token was written although the admin password exists",
    );

    const key = await sessionKey();
    oldLogs.push(await stack.logs());
    await stack.down();
    await stack.up();
    assert.equal(await sessionKey(), key);
    const again = await loggedIn(passwords.admin);
    assert.equal((await again.get("/")).status, 200);
  });

  it("keeps this browser logged in and logs the others out when the password changes", async () => {
    second = await loggedIn(passwords.admin);
    await first.get("/login");
    const page = await first.post("/login", { password: passwords.admin });
    assert.equal(page.status, 303);
    await first.get("/account");
    const changed = await first.post("/account", {
      current: passwords.admin,
      password: passwords.changed,
      repeat: passwords.changed,
    });
    assert.equal(changed.status, 303);
    assert.equal((await first.get("/")).status, 200);
    const sent = await second.get("/");
    assert.equal(sent.status, 303);
    assert.equal(sent.location, "/login");
  });

  it("reset-admin removes the admin password and leaves Samba as it was", async () => {
    await cli(passwords.alice, "user", "add", "alice");
    await cli("", "share", "add", "Data", "--path", "data");
    await cli("", "access", "grant", "Data", "alice", "rw");
    client = await stack.connect("Data", `alice%${passwords.alice}`);
    assert.equal(await client.canWrite("data"), true);
    const config = (await stack.samba("cat", "/data/config/config.json")).stdout;
    await first.get("/");

    second = await loggedIn(passwords.changed);
    assert.equal((await second.get("/")).status, 200);

    const count = (await tokens()).length;
    const result = await stack.samba("reset-admin");
    assert.equal(result.code, 0, result.stderr);
    const token = await newToken(count);

    const sent = await first.get("/");
    assert.equal(sent.status, 303);
    assert.equal(sent.location, "/setup");
    assert.equal((await stack.samba("cat", "/data/config/config.json")).stdout, config);
    assert.equal(await client.canWrite("data"), true, "the open connection was closed");
    assert.equal((await stack.smb("Data", `alice%${passwords.alice}`, "ls")).code, 0);

    await first.get("/setup");
    const done = await first.post("/setup", {
      token,
      password: passwords.changed,
      repeat: passwords.changed,
    });
    assert.equal(done.status, 303);
    const dashboard = await first.get("/");
    assert.match(dashboard.body, /id="fig-shares"[\s\S]*?<b>1<\/b>/);
    assert.match(dashboard.body, /id="fig-users"[\s\S]*?<b>1<\/b>/);

    // Same password as before the reset: a session from before it must still be invalid.
    const old = await second.get("/");
    assert.equal(old.status, 303);
    assert.equal(old.location, "/login");
    client.close();
  });

  it("deletes a share and keeps its files, and another with its files", async () => {
    await first.get("/login");
    await first.post("/login", { password: passwords.changed });
    for (const name of ["Kept", "Gone"]) {
      await cli("", "share", "add", name);
      await cli("", "access", "grant", name, "alice", "rw");
      const written = await stack.smb(name, `alice%${passwords.alice}`, "put /etc/hostname a.txt");
      assert.equal(written.code, 0, written.stderr);
    }
    const exists = async (path: string) => (await stack.samba("test", "-e", path)).code === 0;

    await first.get("/shares/Kept/delete");
    const kept = await first.post("/shares/Kept/delete");
    assert.equal(kept.status, 303, kept.body);
    assert.match((await first.get("/shares")).body, /was deleted\. Its files are kept\./);
    assert.ok(await exists("/shares/Kept/a.txt"));

    const page = await first.get("/shares/Gone/delete");
    assert.match(page.body, /The folder holds 1 file, /);
    assert.match(page.body, /<input type="checkbox" id="deleteFiles"[^>]* checked>/);
    const wrong = await first.post("/shares/Gone/delete", {
      deleteFiles: "on",
      confirmName: "gone",
    });
    assert.equal(wrong.status, 422);
    assert.ok(await exists("/shares/Gone/a.txt"));
    const gone = await first.post("/shares/Gone/delete", {
      deleteFiles: "on",
      confirmName: "Gone",
    });
    assert.equal(gone.status, 303, gone.body);
    assert.match((await first.get("/shares")).body, /was deleted, and so were its files\./);
    assert.equal(await exists("/shares/Gone"), false);
    const left = await stack.samba("find", "/shares", "-name", ".sambadrome-deleting-*");
    assert.equal(left.stdout, "");
    const audit = await first.get("/audit?action=share.del&target=Gone");
    assert.match(audit.body, /share\.del, files deleted/);
    assert.match(audit.body, /share\.del, file deletion started/);
  });

  it("logs out", async () => {
    await first.get("/");
    const page = await first.post("/logout");
    assert.equal(page.status, 303);
    assert.equal(page.location, "/login");
    const after = await first.get("/");
    assert.equal(after.status, 303);
    assert.equal(after.location, "/login");
  });

  it("blocks logins after 10 wrong passwords, until the container restarts", async () => {
    const attacker = new Browser(stack);
    await attacker.get("/login");
    for (let i = 0; i < 10; i++) {
      const page = await attacker.post("/login", { password: `wrong password ${i}` });
      assert.equal(page.status, 401, `attempt ${i + 1}`);
    }
    const blocked = await attacker.post("/login", { password: passwords.changed });
    assert.equal(blocked.status, 429);
    await stack.restart();
    const page = await loggedIn(passwords.changed);
    assert.equal((await page.get("/")).status, 200);
  });

  it("writes no password to the log, config.json or admin.json", async () => {
    const texts = [
      ...oldLogs,
      await stack.logs(),
      (await stack.samba("cat", "/data/config/config.json")).stdout,
      (await stack.samba("cat", "/data/config/admin.json")).stdout,
    ];
    for (const password of used) {
      const forms = [
        password,
        encodeURIComponent(password),
        encodeURIComponent(password).replaceAll("%20", "+"),
      ];
      for (const text of texts) {
        for (const form of forms) assert.ok(!text.includes(form), `found a password: ${form}`);
      }
    }
  });
});
