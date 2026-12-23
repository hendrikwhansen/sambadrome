import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { formFields } from "../form-fields.ts";
import { Browser, type OpenClient, type Page, Stack } from "./harness.ts";

// These tests manage users and shares over HTTP, like a browser without JavaScript, and use the
// shares with an SMB client. They build on each other: every test starts from where the one before
// it ended.

const stack = new Stack();
const browser = new Browser(stack);

const passwords = { admin: "admin first pw+1", alice: "alice-first-pw1", tv: "tv-first-pw-1" };
/** Every password used in this file, to check that none of them was written down. */
const used = new Set(Object.values(passwords));

before(async () => {
  await stack.up();
  const [, token = ""] = /setup token: ([0-9a-f]{32})/.exec(await stack.logs()) ?? [];
  await browser.get("/setup");
  const done = await browser.post("/setup", {
    token,
    password: passwords.admin,
    repeat: passwords.admin,
  });
  assert.equal(done.status, 303, "setup");
});
after(() => stack.destroy());

/** Opens a page, sends its form to `action`, and returns the page that follows. */
async function change(
  page: string,
  action: string,
  fields: Record<string, string> = {},
): Promise<string> {
  assert.equal((await browser.get(page)).status, 200, page);
  const sent = await browser.post(action, fields);
  assert.equal(sent.status, 303, `${action}: ${text(sent)}`);
  return text(await browser.get(sent.location));
}

/** The page as the administrator reads it. */
function text(page: Page): string {
  const main = /<main[\s\S]*<\/main>/.exec(page.body)?.[0] ?? page.body;
  return main
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#39;", "'")
    .replace(/\s+/g, " ");
}

const config = async () => (await stack.samba("cat", "/data/config/config.json")).stdout;

/** config.json without its revision, which also goes up when a change is undone. */
const content = async () => ({ ...JSON.parse(await config()), revision: undefined });

const login = (user: "alice" | "tv") => `${user}%${passwords[user]}`;

const canLogin = async (share: string, user: "alice" | "tv") =>
  (await stack.smb(share, login(user), "ls")).code === 0;

const listed = async () =>
  (await stack.client("smbclient", "-L", "//samba", "-U", login("alice"))).stdout;

describe("users and shares in the web UI", () => {
  let smbd = "";
  const pid = async () => (await stack.samba("cat", "/run/samba/smbd.pid")).stdout.trim();

  it("creates a user and a share that can be used at once", async () => {
    smbd = await pid();
    assert.match(smbd, /^\d+$/);
    const { alice, tv } = passwords;
    const users = await change("/users/_new", "/users", {
      name: "alice",
      password: alice,
      repeat: alice,
    });
    assert.match(users, /User 'alice' was created\./);
    await change("/users/_new", "/users", { name: "tv", password: tv, repeat: tv });

    const share = await change("/shares/_new", "/shares", {
      name: "Data",
      path: "files/data",
      comment: "Shared files",
    });
    assert.match(share, /Share 'Data' was created\./);
    assert.match(share, /Nobody has access to this share yet\./);
    assert.doesNotMatch(share, /Warning/);
    assert.equal(await canLogin("Data", "alice"), false, "before access is given");

    const given = await change("/shares/Data", "/shares/Data/access", {
      user: "alice",
      level: "rw",
    });
    assert.match(given, /User 'alice' has read\/write access to 'Data'\./);
    const put = await stack.smb("Data", login("alice"), "put /etc/hostname a.txt");
    assert.equal(put.code, 0, put.stderr);
    const owner = await stack.client("stat", "-c", "%u:%g", "/shares/files/data/a.txt");
    assert.equal(owner.stdout.trim(), "1234:100");
    assert.equal(await canLogin("Data", "tv"), false, "without access");
  });

  it("creates a share from the form as it is shown, with only the name typed", async () => {
    const shown = formFields((await browser.get("/shares/_new")).body, "/shares");
    assert.equal(shown.path, "");
    const sent = await browser.post("/shares", { ...shown, name: "Photos" });
    assert.equal(sent.status, 303, text(sent));
    const { shares } = JSON.parse(await config()) as { shares: { name: string; path: string }[] };
    assert.equal(shares.find((share) => share.name === "Photos")?.path, "Photos");
    assert.equal((await stack.client("test", "-d", "/shares/Photos")).code, 0);
    await change("/shares/Photos/delete", "/shares/Photos/delete");
  });

  it("changes and removes access, and disconnects only that user", async () => {
    await change("/shares/Data", "/shares/Data/access", { user: "tv", level: "rw" });
    const open: OpenClient[] = [];
    const connect = async (user: "alice" | "tv") => {
      const client = await stack.connect("Data", login(user));
      open.push(client);
      return client;
    };
    try {
      const alice = await connect("alice");
      const tv = await connect("tv");
      assert.equal(await tv.canWrite("files/data"), true, "tv with read/write");
      const reduced = await change("/shares/Data", "/shares/Data/access", {
        user: "tv",
        level: "r",
      });
      assert.match(reduced, /User 'tv' has read access to 'Data'\./);
      assert.equal(await tv.canWrite("files/data"), false, "tv with read");
      const again = await connect("tv");
      assert.equal(await again.canRead("a.txt"), true, "tv reads");

      const raised = await change("/shares/Data", "/shares/Data/access", {
        user: "tv",
        level: "rw",
      });
      assert.match(raised, /Note: clients that are already connected to 'Data' can write/);
      await change("/shares/Data", "/shares/Data/access/remove", { user: "tv" });
      assert.equal(await canLogin("Data", "tv"), false, "tv without access");
      assert.equal(await alice.canWrite("files/data"), true, "alice stays connected");
    } finally {
      for (const client of open) client.close();
    }
  });

  it("edits a share", async () => {
    assert.match(await listed(), /\bData\b.*Shared files/);
    const page = await change("/shares/Data/edit", "/shares/Data/edit", {
      comment: "Comment two",
      readOnly: "on",
    });
    assert.match(page, /Share 'Data' was changed\./);
    assert.match(await listed(), /\bData\b.*Comment two/);
    await stack.smb("Data", login("alice"), "put /etc/hostname b.txt");
    assert.notEqual((await stack.client("test", "-e", "/shares/files/data/b.txt")).code, 0);
    await change("/shares/Data/edit", "/shares/Data/edit", { comment: "", hidden: "on" });
    assert.doesNotMatch(await listed(), /\bData\b/);
    const put = await stack.smb("Data", login("alice"), "put /etc/hostname b.txt");
    assert.equal(put.code, 0, put.stderr);
  });

  it("changes a password, and disables and enables a user", async () => {
    const old = login("alice");
    passwords.alice = "alice-second-pw2";
    used.add(passwords.alice);
    const changed = await change("/users/alice", "/users/alice/password", {
      password: passwords.alice,
      repeat: passwords.alice,
    });
    assert.match(changed, /The password of 'alice' was changed\./);
    assert.notEqual((await stack.smb("Data", old, "ls")).code, 0, "the old password works");
    assert.equal(await canLogin("Data", "alice"), true, "the new password");
    await change("/users/alice", "/users/alice/disable");
    assert.equal(await canLogin("Data", "alice"), false, "disabled");
    await change("/users/alice", "/users/alice/enable");
    assert.equal(await canLogin("Data", "alice"), true, "enabled");
  });

  it("warns about a folder that belongs to somebody else, and leaves it as it is", async () => {
    const made = await stack.samba("mkdir", "-m", "0755", "/shares/old");
    assert.equal(made.code, 0, made.stderr);
    const page = await change("/shares/_new", "/shares", { name: "Old", path: "old" });
    assert.match(page, /Warning: the folder \/shares\/old is owned by 0:0 with mode 755/);
    assert.match(page, /sudo chown -R 1234:100 '\.\/old'/);
    const owner = await stack.samba("stat", "-c", "%u:%g %a", "/shares/old");
    assert.equal(owner.stdout.trim(), "0:0 755");
  });

  it("refuses names and folders that cannot be used, and says why", async () => {
    const before = await config();
    const { tv } = passwords;
    const cases: [string, string, Record<string, string>, RegExp][] = [
      ["/users/_new", "/users", { name: "my user" }, /The user name must be 1 to 32 letters/],
      ["/users/_new", "/users", { name: "root" }, /The user name is a reserved name\./],
      ["/shares/_new", "/shares", { name: "homes" }, /The share name is a reserved name\./],
      ["/shares/_new", "/shares", { name: "Up", path: "../etc" }, /must not contain \. or \.\./],
    ];
    for (const [page, action, fields, message] of cases) {
      await browser.get(page);
      const refused = await browser.post(action, { password: tv, repeat: tv, ...fields });
      assert.equal(refused.status, 422, JSON.stringify(fields));
      assert.match(text(refused), message);
    }
    assert.equal(await config(), before);
  });

  it("rolls back a change that testparm refuses, and says why", async () => {
    const before = await content();
    const replace = await stack.samba(
      "sh",
      "-c",
      "cp -p /usr/bin/testparm /usr/bin/testparm.real && printf '#!/bin/sh\\necho made-up reason >&2\\nexit 1\\n' > /usr/bin/testparm && chmod 755 /usr/bin/testparm",
    );
    assert.equal(replace.code, 0, replace.stderr);
    try {
      await browser.get("/shares/_new");
      const refused = await browser.post("/shares", { name: "Broken" });
      assert.equal(refused.status, 500);
      assert.match(text(refused), /The change was not made\. .*made-up reason/);
      assert.match(refused.body, /value="Broken"/);
    } finally {
      const restore = await stack.samba("mv", "-f", "/usr/bin/testparm.real", "/usr/bin/testparm");
      assert.equal(restore.code, 0, restore.stderr);
    }
    assert.deepEqual(await content(), before);
    assert.equal(await canLogin("Data", "alice"), true, "the old configuration is in force");
    // The page that was shown has the new revision, so it can be sent again.
    assert.equal((await browser.post("/shares", { name: "Broken" })).status, 303);
    await change("/shares/Broken/delete", "/shares/Broken/delete");
  });

  it("refuses a form that is older than a change made with the CLI", async () => {
    await browser.get("/shares/Data/edit");
    const cli = await stack.samba("sambadrome", "share", "edit", "Data", "--comment", "From CLI");
    assert.equal(cli.code, 0, cli.stderr);
    const before = await config();
    const refused = await browser.post("/shares/Data/edit", { comment: "From a browser" });
    assert.equal(refused.status, 409);
    assert.match(text(refused), /have been changed since this page was opened.*Reload the page/);
    assert.equal(await config(), before);
    const page = await change("/shares/Data/edit", "/shares/Data/edit", { comment: "Again" });
    assert.match(page, /Comment Again/);
  });

  it("deletes a share and keeps its files", async () => {
    const asked = text(await browser.get("/shares/Data/delete"));
    assert.match(
      asked,
      /The folder \/shares\/files\/data and the files in it are deleted for good, unless you uncheck/,
    );
    const page = await change("/shares/Data/delete", "/shares/Data/delete");
    assert.match(page, /Share 'Data' was deleted\. Its files are kept\./);
    assert.equal(await canLogin("Data", "alice"), false);
    assert.equal((await stack.client("test", "-e", "/shares/files/data/a.txt")).code, 0);
  });

  it("deletes a user, also from the access lists", async () => {
    await change("/shares/Old", "/shares/Old/access", { user: "alice", level: "r" });
    assert.match(text(await browser.get("/users/alice/delete")), /loses access to: Old/);
    const page = await change("/users/alice/delete", "/users/alice/delete");
    assert.match(page, /User 'alice' was deleted\./);
    assert.ok(!(await config()).includes("alice"));
    assert.notEqual((await stack.samba("id", "alice")).code, 0);
  });

  it("did all of it without restarting smbd", async () => {
    assert.equal(await pid(), smbd);
  });

  it("writes no password to the log or config.json", async () => {
    const texts = [await stack.logs(), await config()];
    assert.match(texts[0] ?? "", /User 'alice' was created\./);
    for (const password of used) {
      for (const form of [password, encodeURIComponent(password).replaceAll("%20", "+")]) {
        for (const found of texts) assert.ok(!found.includes(form), `found a password: ${form}`);
      }
    }
  });
});
