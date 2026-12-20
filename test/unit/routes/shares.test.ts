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
          /<th scope="row"><a[^>]*>(.*?)<\/a><\/th><td>(.*?)<\/td><td>(.*?)<\/td><td>(.*?)<\/td>/g,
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
      assert.equal(created.location, "/shares/Films");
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
      assert.match(body, /Nobody has access to this share yet\./);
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

describe("the page of a share", () => {
  it("is linked from the list, and shows the details and who has access", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/shares")).body, /<a href="\/shares\/Data">Data<\/a>/);
      const { status, body } = await browser.get("/shares/Data");
      assert.equal(status, 200);
      assert.match(body, /<h1>Share Data<\/h1>/);
      assert.match(body, /Folder<\/th><td>\/shares\/files\/data<\/td>/);
      assert.match(body, /Comment<\/th><td>Shared files<\/td>/);
      assert.match(body, /Hidden<\/th><td>No<\/td>/);
      assert.match(body, /Read-only<\/th><td>No<\/td>/);
      assert.match(body, /alice<\/a><\/th>\s*<td>Read\/write<\/td>/);
      assert.match(body, /tv<\/a> \(disabled\)<\/th>\s*<td>Read<\/td>/);
      assert.doesNotMatch(body, /nobody can write to it now/);
    });
  });

  it("says when nobody has access, and when nobody can write", async () => {
    await start(async (browser) => {
      const empty = await browser.get("/shares/Media");
      assert.match(empty.body, /Nobody has access to this share yet\./);
      assert.match(empty.body, /Comment<\/th><td>None<\/td>/);
      assert.match(empty.body, /Hidden<\/th><td>Yes<\/td>/);
    });
    const readOnly = { ...config, shares: [{ ...data, readOnly: true }] };
    await start(async (browser) => {
      assert.match((await browser.get("/shares/Data")).body, /nobody can write to it now\./);
    }, readOnly);
  });

  it("is found in any case, and gives 404 for an unknown share", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/shares/data")).body, /<h1>Share Data<\/h1>/);
      for (const url of ["/shares/Nope", "/shares/Nope/edit", "/shares/Nope/delete"]) {
        assert.equal((await browser.get(url)).status, 404, url);
      }
    });
  });

  it("is linked from the page of a user with access", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/users/alice")).body, /<a href="\/shares\/Data">Data<\/a>/);
    });
  });
});

describe("editing a share", () => {
  it("shows what is there, and not the name or folder as fields", async () => {
    await start(async (browser) => {
      const open = await browser.get("/shares/Data/edit");
      assert.equal(open.status, 200);
      assert.match(open.body, /name="comment" type="text" value="Shared files"/);
      assert.doesNotMatch(open.body, / checked>/);
      assert.doesNotMatch(open.body, /name="(name|path)"/);
      const { body } = await browser.get("/shares/Media/edit");
      assert.match(body, /name="hidden"[^>]* checked>/);
      assert.match(body, /name="readOnly"[^>]* checked>/);
    });
  });

  it("changes the comment, hidden and read-only", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/Data/edit");
      const changed = await browser.post("/shares/Data/edit", {
        comment: "",
        hidden: "on",
        readOnly: "on",
      });
      assert.equal(changed.status, 303);
      assert.equal(changed.location, "/shares/Data");
      assert.deepEqual(web.service.commands(), ["apply", "share-disconnect"]);
      assert.deepEqual(await share(web, "Data"), {
        ...data,
        comment: "",
        browseable: false,
        readOnly: true,
      });
      const page = await browser.get("/shares/Data");
      assert.match(page.body, /Share &#39;Data&#39; was changed\./);

      // Boxes that are not checked are not sent.
      await browser.get("/shares/Data/edit");
      assert.equal((await browser.post("/shares/Data/edit", { comment: "" })).status, 303);
      assert.deepEqual(await share(web, "Data"), { ...data, comment: "" });
      const { body } = await browser.get("/shares/Data");
      assert.match(body, /Note: clients that are already connected to &#39;Data&#39; can write/);
    });
  });

  it("refuses a bad comment next to the field, and keeps what was chosen", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data/edit");
      const page = await browser.post("/shares/Data/edit", { comment: 'a"b', hidden: "on" });
      assert.equal(page.status, 422);
      assert.match(page.body, /<small id="comment-error">The comment must not contain any of/);
      assert.match(page.body, /value="a&quot;b"/);
      assert.match(page.body, /name="hidden"[^>]* checked>/);
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("is rolled back when testparm refuses it, and says why", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data/edit");
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares/Data/edit", { comment: "New" });
      assert.equal(page.status, 500);
      assert.match(page.body, /<h1>Edit share Data<\/h1>/);
      assert.match(page.body, /Testparm rejected smb\.conf: bad line\./);
      assert.match(page.body, /value="New"/);
      assert.deepEqual(content(await store.load()), content(config));
    });
  });
});

describe("deleting a share", () => {
  it("asks first, and says that the folder is kept", async () => {
    await start(async (browser, { store }) => {
      assert.match((await browser.get("/shares/Data")).body, /<a href="\/shares\/Data\/delete">/);
      const { status, body } = await browser.get("/shares/Data/delete");
      assert.equal(status, 200);
      assert.match(body, /<h1>Delete share Data\?<\/h1>/);
      assert.match(body, /The folder \/shares\/files\/data and the files in it are kept\./);
      assert.match(body, /<a href="\/shares\/Data">Go back without deleting<\/a>/);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("deletes the share and touches no folder", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data/delete");
      const deleted = await browser.post("/shares/Data/delete");
      assert.equal(deleted.status, 303);
      assert.equal(deleted.location, "/shares");
      assert.deepEqual(service.commands(), ["apply", "share-disconnect"]);
      assert.deepEqual((await store.load()).shares, [media]);
      const { body } = await browser.get("/shares");
      assert.match(body, /Share &#39;Data&#39; was deleted\. Its files are kept\./);
    });
  });

  it("keeps the share when smbctl refuses the new configuration", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data/delete");
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares/Data/delete");
      assert.equal(page.status, 500);
      assert.match(page.body, /<h1>Delete share Data\?<\/h1>/);
      assert.deepEqual(content(await store.load()), content(config));
    });
  });
});

describe("an old page of a share", () => {
  it("can neither edit nor delete", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data");
      await addUser(service, { name: "eve", password: "secret123" });
      service.calls.length = 0;
      const before = await store.load();
      for (const url of ["/shares/Data/edit", "/shares/Data/delete"]) {
        const page = await browser.post(url, { comment: "New", revision: "4" });
        assert.equal(page.status, 409, url);
        assert.ok(page.body.includes(`<a href="${url}">Reload the page</a>`), url);
      }
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await store.load(), before);
    });
  });
});
