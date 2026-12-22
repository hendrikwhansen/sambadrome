import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { ServiceError } from "../../../src/errors.ts";
import { addUser, deleteUser } from "../../../src/samba/users.ts";
import { content } from "../samba/context.ts";
import { Browser, type TestWeb, withWeb } from "../web.ts";

const SECRET = "s3cret-Passw0rd";
const createdAt = "2026-12-18T10:00:00Z";

const config: Config = {
  version: 1,
  revision: 4,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [
        { user: "alice", level: "rw" },
        { user: "tv", level: "r" },
      ],
    },
    {
      name: "Media",
      path: "media",
      comment: "",
      browseable: true,
      readOnly: true,
      access: [{ user: "alice", level: "rw" }],
    },
  ],
  users: [
    { name: "alice", enabled: true, createdAt },
    { name: "tv", enabled: false, createdAt },
  ],
};

/** Runs a test with a logged-in browser, and checks that the password was not written down. */
async function start(run: (browser: Browser, web: TestWeb) => Promise<void>): Promise<void> {
  await withWeb(
    async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      await run(browser, web);
      assert.ok(!web.log().includes(SECRET));
    },
    { config },
  );
}

const form = (fields: Record<string, string> = {}) => ({
  name: "bob",
  password: SECRET,
  repeat: SECRET,
  ...fields,
});

describe("the list of users", () => {
  it("shows every user with status and shares", async () => {
    await start(async (browser) => {
      const { status, body } = await browser.get("/users");
      assert.equal(status, 200);
      const rows = [
        ...body.matchAll(
          /<th scope="row"><a[^>]*>(.*?)<\/a><\/th><td[^>]*>(.*?)<\/td><td[^>]*>(.*?)<\/td>/g,
        ),
      ].map((row) => row.slice(1).map((cell) => cell.replace(/<[^>]*>/g, "")));
      assert.deepEqual(rows, [
        ["alice", "Enabled", "Data, Media"],
        ["tv", "Disabled", "Data"],
      ]);
      assert.match(body, /<span class="tag warn dot">Disabled<\/span>/);
      assert.match(body, /<a href="\/users\/_new" class="btn primary">.*New user<\/a>/);
    });
  });

  it("says so when there are none", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const { body } = await browser.get("/users");
      assert.match(body, /<h2>There are no users yet<\/h2>/);
      assert.match(body, /Clients log in as a user to open a share\./);
      assert.equal(body.split('href="/users/_new"').length, 2, "one button for a new user");
      assert.doesNotMatch(body, /<table/);
    });
  });

  it("shows the reason when config.json cannot be used", async () => {
    await start(async (browser, { store }) => {
      await writeFile(store.file, "{");
      const { status, body } = await browser.get("/users");
      assert.equal(status, 500);
      assert.match(body, /is not valid JSON/);
    });
  });
});

describe("a new user", () => {
  it("is created, and shown in the list with a message", async () => {
    await start(async (browser, { service, store, log }) => {
      const page = await browser.get("/users/_new");
      assert.equal(page.status, 200);
      assert.equal(browser.revision, "4");
      const created = await browser.post("/users", form());
      assert.equal(created.status, 303);
      assert.equal(created.location, "/users");
      assert.deepEqual(service.commands(), ["user-add"]);
      assert.equal(service.calls[0]?.stdin, `${SECRET}\n`);
      assert.equal((await store.load()).users.at(-1)?.name, "bob");
      const { body } = await browser.get("/users");
      assert.match(body, /User &#39;bob&#39; was created\./);
      assert.doesNotMatch(body, /Warning/);
      assert.match(body, /<a href="\/users\/bob">bob<\/a>/);
      assert.match(body, />bob<\/a><\/th><td>.*?<\/td><td data-label="Shares">None<\/td>/);
      assert.match(log(), /User 'bob' was created\./);
    });
  });

  it("can have a short password, with a warning", async () => {
    await start(async (browser) => {
      await browser.get("/users/_new");
      const created = await browser.post("/users", form({ password: "short", repeat: "short" }));
      assert.equal(created.status, 303);
      const { body } = await browser.get("/users");
      assert.match(body, /Warning: the password has fewer than 8 characters\./);
    });
  });

  const refused: [string, Record<string, string>, number, string, RegExp][] = [
    ["a bad name", { name: "bad name" }, 422, "name", /The user name must be 1 to 32 letters/],
    ["a reserved name", { name: "root" }, 422, "name", /The user name is a reserved name\./],
    ["a name in use", { name: "Alice" }, 409, "name", /The user &#39;alice&#39; already exists\./],
    ["no password", { password: "", repeat: "" }, 422, "password", /must not be empty\./],
    ["two passwords", { repeat: "other" }, 422, "repeat", /The passwords do not match\./],
  ];
  for (const [what, fields, status, field, message] of refused) {
    it(`is refused with ${what}, next to the field`, async () => {
      await start(async (browser, { service, store }) => {
        await browser.get("/users/_new");
        const sent = form(fields);
        const page = await browser.post("/users", sent);
        assert.equal(page.status, status);
        const error = new RegExp(`<small class="err" id="${field}-error">(.*?)</small>`).exec(
          page.body,
        )?.[1];
        assert.match(error ?? "", message);
        assert.equal(page.body.split('aria-invalid="true"').length, 2, "one field is marked");
        assert.ok(page.body.includes(`name="name" type="text" value="${sent.name}"`));
        assert.ok(!page.body.includes(SECRET));
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), config);
      });
    });
  }

  it("has a form that can be cancelled", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/users/_new");
      assert.match(body, /<a href="\/users" class="btn">Cancel<\/a>/);
    });
  });

  it("is refused when the configuration has changed, until the page is loaded again", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/users/_new");
      await addUser(service, { name: "eve", password: SECRET });
      const before = await store.load();
      for (let i = 0; i < 2; i++) {
        const page = await browser.post("/users", form());
        assert.equal(page.status, 409);
        assert.match(page.body, /have been changed since this page was opened/);
        assert.match(page.body, /<a href="\/users\/_new">Reload the page<\/a>/);
        assert.match(page.body, /value="bob"/);
      }
      assert.deepEqual(await store.load(), before);
      await browser.get("/users/_new");
      assert.equal((await browser.post("/users", form())).status, 303);
    });
  });

  it("is refused without a revision", async () => {
    await start(async (browser, { store }) => {
      await browser.get("/users/_new");
      for (const revision of ["", "x", "-4", "4.0", " 4"]) {
        const page = await browser.post("/users", form({ revision }));
        assert.equal(page.status, 409, JSON.stringify(revision));
      }
      assert.deepEqual(await store.load(), config);
    });
  });

  it("is refused without a CSRF token", async () => {
    await start(async (browser, { store }) => {
      await browser.get("/users/_new");
      assert.equal((await browser.post("/users", form({ _csrf: "" }))).status, 403);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("shows what smbctl says when it fails, and can be sent again", async () => {
    await start(async (browser, { service, store, log }) => {
      await browser.get("/users/_new");
      service.fail("user-add", 1, "cannot add <bob>\nthe disk is full");
      const page = await browser.post("/users", form());
      assert.equal(page.status, 500);
      assert.match(
        page.body,
        /The change was not made\. Cannot add &lt;bob&gt;\nthe disk is full\./,
      );
      assert.match(page.body, /value="bob"/);
      assert.doesNotMatch(page.body, /Reload the page/);
      assert.match(log(), /the disk is full/);
      assert.deepEqual(content(await store.load()), content(config));
      service.succeed("user-add");
      assert.equal((await browser.post("/users", form())).status, 303);
    });
  });

  it("answers 503 while another change is in progress", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/users/_new");
      service.lock.run = () =>
        Promise.reject(new ServiceError("busy", "another change is in progress"));
      const page = await browser.post("/users", form());
      assert.equal(page.status, 503);
      assert.match(page.body, /Another change is in progress\./);
      assert.equal(browser.revision, "4");
      assert.deepEqual(await store.load(), config);
    });
  });

  it("shows the reason when config.json cannot be used", async () => {
    await start(async (browser, { store }) => {
      await browser.get("/users/_new");
      await writeFile(store.file, "{");
      const page = await browser.post("/users", form());
      assert.equal(page.status, 500);
      assert.match(page.body, /is not valid JSON/);
    });
  });
});

describe("the page of a user", () => {
  it("is linked from the list, and shows status, shares and actions", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/users")).body, /<a href="\/users\/alice">alice<\/a>/);
      const alice = await browser.get("/users/alice");
      assert.equal(alice.status, 200);
      assert.match(alice.body, /<title>User alice - Sambadrome<\/title>/);
      assert.match(alice.body, /<h1>alice<\/h1>\s*<span class="tag ok dot">Enabled<\/span>/);
      assert.match(alice.body, /action="\/users\/alice\/disable"/);
      assert.doesNotMatch(alice.body, /action="\/users\/alice\/enable"/);
      assert.match(alice.body, /Data<\/a><\/th><td data-label="Access">Read\/write<\/td>/);
      assert.match(
        alice.body,
        /Media<\/a><\/th><td data-label="Access">Read\/write, but the share is read-only<\/td>/,
      );
      const tv = await browser.get("/users/tv");
      assert.match(tv.body, /<span class="tag warn dot">Disabled<\/span>/);
      assert.match(tv.body, /The user cannot connect to any share\./);
      assert.match(tv.body, /action="\/users\/tv\/enable"/);
      assert.match(tv.body, /Data<\/a><\/th><td data-label="Access">Read<\/td>/);
      assert.doesNotMatch(tv.body, /Media/);
    });
  });

  it("says what disabling and deleting the user does", async () => {
    await start(async (browser, { service }) => {
      const alice = (await browser.get("/users/alice")).body;
      assert.match(
        alice,
        /id="status-hint">Disabling the user closes the user&#39;s connections at once\. The password and the access to shares are kept\.<\/p>/,
      );
      assert.match(alice, />The user loses access to Data, Media\. No files are deleted\.<\/p>/);
      await addUser(service, { name: "bob", password: SECRET });
      const bob = (await browser.get("/users/bob")).body;
      assert.match(bob, />The user has no access to any share\. No files are deleted\.<\/p>/);
    });
  });

  it("is found in any case, and gives 404 for an unknown user", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/users/ALICE")).body, /<h1>alice<\/h1>/);
      for (const url of ["/users/bob", "/users/bob/delete", "/users/_other"]) {
        const page = await browser.get(url);
        assert.equal(page.status, 404, url);
        assert.match(page.body, /This page does not exist\./);
      }
      await browser.get("/users/alice");
      assert.equal((await browser.post("/users/bob/disable")).status, 404);
    });
  });
});

describe("changing a user", () => {
  it("changes the password and returns to the page", async () => {
    await start(async (browser, { service, store, log }) => {
      await browser.get("/users/alice");
      const changed = await browser.post("/users/alice/password", {
        password: SECRET,
        repeat: SECRET,
      });
      assert.equal(changed.status, 303);
      assert.equal(changed.location, "/users/alice");
      assert.deepEqual(service.commands(), ["user-passwd", "user-disconnect"]);
      assert.equal(service.calls[0]?.stdin, `${SECRET}\n`);
      assert.deepEqual(await store.load(), config);
      const { body } = await browser.get("/users/alice");
      assert.match(body, /The password of &#39;alice&#39; was changed\./);
      assert.match(log(), /The password of 'alice' was changed\./);
    });
  });

  it("refuses a new password that cannot be used, next to the field", async () => {
    await start(async (browser, { service }) => {
      await browser.get("/users/alice");
      const differs = await browser.post("/users/alice/password", {
        password: SECRET,
        repeat: "other",
      });
      assert.equal(differs.status, 422);
      assert.match(
        differs.body,
        /<small class="err" id="repeat-error">The passwords do not match\.<\/small>/,
      );
      assert.match(differs.body, /<h1>alice<\/h1>/);
      assert.ok(!differs.body.includes(SECRET));
      const long = "x".repeat(128);
      const page = await browser.post("/users/alice/password", { password: long, repeat: long });
      assert.equal(page.status, 422);
      assert.match(
        page.body,
        /<small class="err" id="password-error">The password must be at most 127/,
      );
      assert.deepEqual(service.calls, []);
    });
  });

  it("disables and enables", async () => {
    await start(async (browser, { service, store }) => {
      const enabled = async () =>
        (await store.load()).users.find((user) => user.name === "alice")?.enabled;
      await browser.get("/users/alice");
      const disabled = await browser.post("/users/alice/disable");
      assert.equal(disabled.status, 303);
      assert.equal(disabled.location, "/users/alice");
      assert.equal(await enabled(), false);
      const page = await browser.get("/users/alice");
      assert.match(page.body, /User &#39;alice&#39; is disabled\./);
      assert.equal((await browser.post("/users/alice/enable")).status, 303);
      assert.equal(await enabled(), true);
      assert.match((await browser.get("/users/alice")).body, /User &#39;alice&#39; is enabled\./);
      assert.deepEqual(service.commands(), ["user-disable", "user-disconnect", "user-enable"]);
    });
  });

  it("warns when a client could not be disconnected", async () => {
    await start(async (browser, { service }) => {
      service.fail("user-disconnect", 3);
      await browser.get("/users/alice");
      assert.equal((await browser.post("/users/alice/disable")).status, 303);
      const { body } = await browser.get("/users/alice");
      assert.match(body, /Warning: the change is in force, but a client connected as &#39;alice/);
    });
  });

  it("shows what smbctl says when it fails", async () => {
    await start(async (browser, { service, store }) => {
      service.fail("user-enable", 1, "'tv' has no Samba password. Set one first");
      await browser.get("/users/tv");
      const page = await browser.post("/users/tv/enable");
      assert.equal(page.status, 500);
      assert.match(page.body, /<h1>tv<\/h1>/);
      assert.match(page.body, /&#39;tv&#39; has no Samba password\. Set one first\./);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("is refused from an old page", async () => {
    await start(async (browser, { service }) => {
      await browser.get("/users/alice");
      await addUser(service, { name: "eve", password: SECRET });
      service.calls.length = 0;
      const before = await service.store.load();
      const passwords = { password: SECRET, repeat: SECRET };
      for (const [action, url] of [
        ["password", "/users/alice"],
        ["disable", "/users/alice"],
        ["enable", "/users/alice"],
        ["delete", "/users/alice/delete"],
      ] as const) {
        const page = await browser.post(`/users/alice/${action}`, { ...passwords, revision: "4" });
        assert.equal(page.status, 409, action);
        assert.ok(page.body.includes(`<a href="${url}">Reload the page</a>`), action);
      }
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await service.store.load(), before);
    });
  });

  it("says why when somebody else has deleted the user", async () => {
    await start(async (browser, { service }) => {
      await browser.get("/users/alice");
      await deleteUser(service, { name: "alice" });
      const page = await browser.post("/users/alice/disable");
      assert.equal(page.status, 409);
      assert.match(page.body, /have been changed since this page was opened/);
    });
  });
});

describe("deleting a user", () => {
  it("asks first, and names the shares the user loses access to", async () => {
    await start(async (browser, { store }) => {
      assert.match(
        (await browser.get("/users/alice")).body,
        /<a href="\/users\/alice\/delete" class="btn danger" aria-label="Delete the user">Delete<\/a>/,
      );
      const { status, body } = await browser.get("/users/alice/delete");
      assert.equal(status, 200);
      assert.match(body, /<h1>Delete user alice\?<\/h1>/);
      assert.match(body, /<li>Data<\/li>\s*<li>Media<\/li>/);
      assert.match(body, /<a href="\/users\/alice" class="btn">Cancel<\/a>/);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("deletes the user, also from every share", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/users/alice/delete");
      const deleted = await browser.post("/users/alice/delete");
      assert.equal(deleted.status, 303);
      assert.equal(deleted.location, "/users");
      assert.deepEqual(service.commands(), ["apply", "user-del"]);
      const { users, shares } = await store.load();
      assert.deepEqual(
        users.map((user) => user.name),
        ["tv"],
      );
      assert.ok(shares.every((share) => share.access.every((entry) => entry.user !== "alice")));
      assert.match((await browser.get("/users")).body, /User &#39;alice&#39; was deleted\./);
    });
  });

  it("keeps the user when smbctl refuses the new configuration, and says why", async () => {
    await start(async (browser, { service, store }) => {
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      await browser.get("/users/alice/delete");
      const page = await browser.post("/users/alice/delete");
      assert.equal(page.status, 500);
      assert.match(page.body, /<h1>Delete user alice\?<\/h1>/);
      assert.match(
        page.body,
        /Samba(?:'|&#39;)s configuration check \(testparm\) refused the new smb\.conf/,
      );
      assert.match(page.body, /<details>.*<code>testparm rejected smb\.conf: bad line<\/code>/s);
      assert.deepEqual(content(await store.load()), content(config));
      service.succeed("apply");
      assert.equal((await browser.post("/users/alice/delete")).status, 303);
    });
  });
});
