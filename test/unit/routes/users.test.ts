import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { ServiceError } from "../../../src/errors.ts";
import { addUser } from "../../../src/samba/users.ts";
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
  it("shows every user with status and number of shares", async () => {
    await start(async (browser) => {
      const { status, body } = await browser.get("/users");
      assert.equal(status, 200);
      const rows = [...body.matchAll(/<th scope="row">(.*?)<\/th><td>(.*?)<\/td><td>(.*?)<\/td>/g)];
      assert.deepEqual(
        rows.map((row) => row.slice(1)),
        [
          ["alice", "Enabled", "2"],
          ["tv", "Disabled", "1"],
        ],
      );
      assert.match(body, /<a href="\/users\/_new" role="button">New user<\/a>/);
    });
  });

  it("says so when there are none", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const { body } = await browser.get("/users");
      assert.match(body, /There are no users yet\./);
      assert.doesNotMatch(body, /<table>/);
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
      assert.match(body, /<th scope="row">bob<\/th>/);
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
        const error = new RegExp(`<small id="${field}-error">(.*?)</small>`).exec(page.body)?.[1];
        assert.match(error ?? "", message);
        assert.equal(page.body.split('aria-invalid="true"').length, 2, "one field is marked");
        assert.ok(page.body.includes(`name="name" type="text" value="${sent.name}"`));
        assert.ok(!page.body.includes(SECRET));
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), config);
      });
    });
  }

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
