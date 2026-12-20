import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { Config, Share } from "../../../src/config/schema.ts";
import { addUser } from "../../../src/samba/users.ts";
import { content } from "../samba/context.ts";
import { Browser, type TestWeb, withWeb } from "../web.ts";

const createdAt = "2026-12-18T10:00:00Z";

const data: Share = {
  name: "Data",
  path: "files/data",
  comment: "Shared files",
  browseable: true,
  readOnly: false,
  access: [
    { user: "alice", level: "rw" },
    { user: "tv", level: "r" },
  ],
};
const media: Share = {
  name: "Media",
  path: "media",
  comment: "",
  browseable: false,
  readOnly: true,
  access: [],
};

const config: Config = {
  version: 1,
  revision: 4,
  shares: [data, media],
  users: [
    { name: "alice", enabled: true, createdAt },
    { name: "tv", enabled: false, createdAt },
    { name: "bob", enabled: true, createdAt },
  ],
};

/** Runs a test with a logged-in browser. */
async function start(
  run: (browser: Browser, web: TestWeb) => Promise<void>,
  initial = config,
): Promise<void> {
  await withWeb(
    async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      await run(browser, web);
    },
    { config: initial },
  );
}

const share = async (web: TestWeb, name: string) =>
  (await web.store.load()).shares.find((candidate) => candidate.name === name);

describe("the list of shares", () => {
  it("shows every share with folder, read-only and number of users", async () => {
    await start(async (browser) => {
      const { status, body } = await browser.get("/shares");
      assert.equal(status, 200);
      const rows = [
        ...body.matchAll(
          /<th scope="row">(.*?)<\/th><td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td>/g,
        ),
      ];
      assert.deepEqual(
        rows.map((row) => row.slice(1)),
        [
          ["Data", "/shares/files/data", "No", "2"],
          ["Media", "/shares/media", "Yes", "0"],
        ],
      );
      assert.match(body, /<a href="\/shares\/_new" role="button">New share<\/a>/);
    });
  });

  it("says so when there are none", async () => {
    await start(
      async (browser) => {
        const { body } = await browser.get("/shares");
        assert.match(body, /There are no shares yet\./);
        assert.doesNotMatch(body, /<table>/);
      },
      { ...config, shares: [] },
    );
  });

  it("shows the reason when config.json cannot be used", async () => {
    await start(async (browser, { store }) => {
      await writeFile(store.file, "{");
      const { status, body } = await browser.get("/shares");
      assert.equal(status, 500);
      assert.match(body, /is not valid JSON/);
    });
  });
});

describe("a new share", () => {
  it("is created with the fields of the form", async () => {
    await start(async (browser, web) => {
      const page = await browser.get("/shares/_new");
      assert.equal(page.status, 200);
      assert.doesNotMatch(page.body, / checked>/);
      const created = await browser.post("/shares", {
        name: "Films",
        path: "media/films",
        comment: "Films & series",
        hidden: "on",
        readOnly: "on",
      });
      assert.equal(created.status, 303);
      assert.deepEqual(web.service.commands(), ["share-mkdir", "apply"]);
      assert.deepEqual(await share(web, "Films"), {
        name: "Films",
        path: "media/films",
        comment: "Films & series",
        browseable: false,
        readOnly: true,
        access: [],
      });
      const { body } = await browser.get(created.location ?? "");
      assert.match(body, /Share &#39;Films&#39; was created\./);
      assert.doesNotMatch(body, /Warning/);
      assert.match(web.log(), /Share 'Films' was created\./);
    });
  });

  it("is visible and writable, with a folder of the same name, when only the name is given", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/_new");
      const created = await browser.post("/shares", { name: "Photos", path: "", comment: "" });
      assert.equal(created.status, 303);
      assert.deepEqual(await share(web, "Photos"), {
        name: "Photos",
        path: "Photos",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [],
      });
    });
  });

  it("gives a warning with a command when the folder has another owner", async () => {
    await start(async (browser, { service }) => {
      service.output("share-mkdir", "exists 0:0 755 no-access\n");
      await browser.get("/shares/_new");
      const created = await browser.post("/shares", { name: "Old", path: "it's old" });
      assert.equal(created.status, 303);
      const { body } = await browser.get(created.location ?? "");
      assert.match(body, /Warning: the folder \/shares\/it&#39;s old is owned by 0:0/);
      assert.match(body, /<pre><code>sudo chown -R 1000:1000 [^<]+<\/code><\/pre>/);
    });
  });

  const refused: [string, Record<string, string>, number, string, RegExp][] = [
    ["a bad name", { name: "my share" }, 422, "name", /The share name must be 1 to 32 letters/],
    ["a reserved name", { name: "Homes" }, 422, "name", /The share name is a reserved name\./],
    ["a name in use", { name: "data" }, 409, "name", /The share &#39;Data&#39; already exists\./],
    ["a path with ..", { path: "a/../b" }, 422, "path", /The folder must not contain \. or \.\./],
    ["an absolute path", { path: "/etc" }, 422, "path", /The folder must be relative to \/shares/],
    ["a bad comment", { comment: "100 %" }, 422, "comment", /The comment must not contain any of/],
  ];
  for (const [what, fields, status, field, message] of refused) {
    it(`is refused with ${what}, next to the field`, async () => {
      await start(async (browser, { service, store }) => {
        await browser.get("/shares/_new");
        const sent = { name: "New", path: "new", comment: "Text", readOnly: "on", ...fields };
        const page = await browser.post("/shares", sent);
        assert.equal(page.status, status);
        const error = new RegExp(`<small id="${field}-error">(.*?)</small>`).exec(page.body)?.[1];
        assert.match(error ?? "", message);
        assert.equal(page.body.split('aria-invalid="true"').length, 2, "one field is marked");
        for (const name of ["name", "path", "comment"] as const) {
          assert.ok(page.body.includes(`name="${name}" type="text" value="${sent[name]}"`), name);
        }
        assert.match(page.body, /name="readOnly"[^>]* checked>/);
        assert.doesNotMatch(page.body, /name="hidden"[^>]* checked>/);
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), config);
      });
    });
  }

  it("is refused when the configuration has changed", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/_new");
      await addUser(web.service, { name: "eve", password: "secret123" });
      const page = await browser.post("/shares", { name: "New" });
      assert.equal(page.status, 409);
      assert.match(page.body, /<a href="\/shares\/_new">Reload the page<\/a>/);
      assert.equal(await share(web, "New"), undefined);
    });
  });

  it("is rolled back when testparm refuses it, and can be sent again", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/_new");
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares", { name: "New" });
      assert.equal(page.status, 500);
      assert.match(page.body, /Testparm rejected smb\.conf: bad line\./);
      assert.match(page.body, /value="New"/);
      assert.deepEqual(content(await store.load()), content(config));
      service.succeed("apply");
      assert.equal((await browser.post("/shares", { name: "New" })).status, 303);
    });
  });
});
