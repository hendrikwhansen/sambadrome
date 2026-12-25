import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { Config, Share } from "../../../src/config/schema.ts";
import { askDisk } from "../../../src/samba/disk.ts";
import { deleteShare, editShare } from "../../../src/samba/shares.ts";
import { addUser } from "../../../src/samba/users.ts";
import { formFields } from "../../form-fields.ts";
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
  it("shows every share with folder, users with access, hidden and read-only", async () => {
    await start(async (browser) => {
      const { status, body } = await browser.get("/shares");
      assert.equal(status, 200);
      const rows = [
        ...body.matchAll(
          /<th scope="row"><a[^>]*>(.*?)<\/a><\/th><td[^>]*>(.*?)<\/td><td[^>]*>(.*?)<\/td><td[^>]*>(.*?)<\/td>/g,
        ),
      ].map((row) => row.slice(1).map((cell) => cell.replace(/<[^>]*>/g, " ").trim()));
      assert.deepEqual(rows, [
        ["Data", "/shares/files/data", "alice, tv", ""],
        ["Media", "/shares/media", "Nobody has access", "Hidden  Read-only"],
      ]);
      assert.match(body, /<span class="tag warn">Nobody has access<\/span>/);
      assert.match(body, /<a href="\/shares\/_new" class="btn primary">.*New share<\/a>/);
    });
  });

  it("says so when there are none", async () => {
    await start(
      async (browser) => {
        const { body } = await browser.get("/shares");
        assert.match(body, /<h2>There are no shares yet<\/h2>/);
        assert.match(body, /A share is a folder that clients can open on the network\./);
        assert.equal(body.split('href="/shares/_new"').length, 2, "one button for a new share");
        assert.doesNotMatch(body, /<table/);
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

/** The "Options" group with its two labelled checkboxes, on the new and the edit form. */
function assertOptions(body: string): void {
  assert.match(body, /role="group" aria-labelledby="options-label"/);
  assert.match(body, /id="options-label">Options<\/span>/);
  assert.match(body, /<label for="hidden">Hidden<\/label>/);
  assert.match(body, /<label for="readOnly">Read-only<\/label>/);
}

describe("a new share", () => {
  it("has labelled options and can be cancelled", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/_new");
      assertOptions(body);
      assert.match(body, /<a href="\/shares" class="btn">Cancel<\/a>/);
    });
  });

  it("is created with the fields of the form", async () => {
    await start(async (browser, web) => {
      const page = await browser.get("/shares/_new");
      assert.equal(page.status, 200);
      assert.doesNotMatch(page.body, / checked>/);
      assert.match(page.body, /<span id="path-prefix">\/shares\/<\/span>/);
      assert.match(page.body, /aria-describedby="path-prefix path-hint"/);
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
      const { body } = await browser.get("/shares/_new");
      const shown = formFields(body, "/shares");
      assert.deepEqual(
        { ...shown, _csrf: "" },
        { _csrf: "", revision: "4", name: "", path: "", comment: "", timeMachineGB: "" },
      );
      const created = await browser.post("/shares", { ...shown, name: "Photos" });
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
    [
      "an absolute path",
      { path: "/etc" },
      422,
      "path",
      /The folder must be relative to the storage, such as \/shares/,
    ],
    ["a bad comment", { comment: "100 %" }, 422, "comment", /The comment must not contain any of/],
  ];
  for (const [what, fields, status, field, message] of refused) {
    it(`is refused with ${what}, next to the field`, async () => {
      await start(async (browser, { service, store }) => {
        await browser.get("/shares/_new");
        const sent = { name: "New", path: "new", comment: "Text", readOnly: "on", ...fields };
        const page = await browser.post("/shares", sent);
        assert.equal(page.status, status);
        assert.match(page.body, /<a href="\/shares" aria-current="page">/);
        const error = new RegExp(`<small class="err" id="${field}-error">(.*?)</small>`).exec(
          page.body,
        )?.[1];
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
    await start(async (browser, web) => {
      const { service, store } = web;
      await browser.get("/shares/_new");
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares", { name: "New" });
      assert.equal(page.status, 500);
      assert.match(
        page.body,
        /Samba(?:'|&#39;)s configuration check \(testparm\) refused the new smb\.conf/,
      );
      assert.match(page.body, /<details>.*<code>testparm rejected smb\.conf: bad line<\/code>/s);
      assert.match(web.log(), /testparm rejected smb\.conf: bad line/);
      assert.match(page.body, /value="New"/);
      assert.deepEqual(content(await store.load()), content(config));
      service.succeed("apply");
      assert.equal((await browser.post("/shares", { name: "New" })).status, 303);
    });
  });
});

const mac: Share = { ...media, name: "Mac", path: "mac", readOnly: false, timeMachineGB: 500 };
const withMac: Config = { ...config, shares: [data, mac] };

/** The text of the error at a field, if there is one. */
const errorAt = (body: string, field: string) =>
  new RegExp(`<small class="err" id="${field}-error">(.*?)</small>`).exec(body)?.[1];

describe("a new Time Machine share", () => {
  it("has a box without a check mark, and a field for the limit that is not required", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/_new");
      assert.match(body, /<label for="timeMachine">Time Machine<\/label>/);
      assert.doesNotMatch(body, /name="timeMachine"[^>]* checked>/);
      const input = /<input id="timeMachineGB"[^>]*>/.exec(body)?.[0] ?? "";
      assert.match(input, /inputmode="numeric"/);
      assert.doesNotMatch(input, /required/);
      assert.match(body, /<span id="timeMachineGB-suffix">GB<\/span>/);
    });
  });

  it("is stored with the limit", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/_new");
      const fields = { name: "Mac", timeMachine: "on", timeMachineGB: "500" };
      assert.equal((await browser.post("/shares", fields)).status, 303);
      assert.equal((await share(web, "Mac"))?.timeMachineGB, 500);
    });
  });

  it("is an ordinary share when only the limit is filled in", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/_new");
      const fields = { name: "Plain", timeMachineGB: "500" };
      assert.equal((await browser.post("/shares", fields)).status, 303);
      const stored = await share(web, "Plain");
      assert.ok(stored);
      assert.ok(!("timeMachineGB" in stored));
    });
  });

  const refused: [string, Record<string, string>, number, string][] = [
    ["a limit of no-limit", { timeMachineGB: "no-limit" }, 422, "timeMachineGB"],
    ["a limit of off", { timeMachineGB: "off" }, 422, "timeMachineGB"],
    ["a limit of 0", { timeMachineGB: "0" }, 422, "timeMachineGB"],
    ["a limit with a decimal point", { timeMachineGB: "1.5" }, 422, "timeMachineGB"],
    ["Read-only", { readOnly: "on" }, 422, "readOnly"],
    ["the folder of another share", { path: "files/data" }, 409, "path"],
  ];
  for (const [what, fields, status, field] of refused) {
    it(`is refused with ${what}, next to the field`, async () => {
      await start(async (browser, { service, store }) => {
        await browser.get("/shares/_new");
        const sent: Record<string, string> = {
          name: "Mac",
          path: "mac",
          timeMachine: "on",
          timeMachineGB: "500",
          ...fields,
        };
        const page = await browser.post("/shares", sent);
        assert.equal(page.status, status);
        assert.ok(errorAt(page.body, field), field);
        assert.equal(page.body.split('aria-invalid="true"').length, 2, "one field is marked");
        for (const name of ["name", "path", "timeMachineGB"] as const) {
          assert.ok(page.body.includes(`name="${name}" type="text" value="${sent[name]}"`), name);
        }
        assert.match(page.body, /name="timeMachine"[^>]* checked>/);
        assert.equal(/name="readOnly"[^>]* checked>/.test(page.body), sent.readOnly === "on");
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), config);
      });
    });
  }

  for (const [what, timeMachineGB] of [
    ["an empty limit", ""],
    ["a limit of only spaces", "   "],
  ] as const) {
    it(`has no limit with ${what}`, async () => {
      await start(async (browser, web) => {
        await browser.get("/shares/_new");
        const fields = { name: "Mac", timeMachine: "on", timeMachineGB };
        assert.equal((await browser.post("/shares", fields)).status, 303);
        const stored = await share(web, "Mac");
        assert.equal(stored?.timeMachine, true);
        assert.ok(!("timeMachineGB" in (stored ?? {})));
      });
    });
  }

  it("says what the limit means, and nothing about backups only", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/_new");
      assert.match(body, /can still be used for other files/);
      assert.match(body, /Without a limit, backups can fill the disk/);
      assert.match(body, /With a limit here, every client sees a disk of that size/);
      assert.doesNotMatch(body, /nothing else/);
      assert.doesNotMatch(body, /This cannot be changed later/);
    });
  });

  it("warns when the limit is larger than the free space", async () => {
    await start(async (browser, { service }) => {
      // Without the folder there is nothing to measure, and no warning.
      await mkdir(join(service.sharesDir, "mac"), { recursive: true });
      service.freeBytes = async () => 0;
      await browser.get("/shares/_new");
      const fields = { name: "Mac", path: "mac", timeMachine: "on", timeMachineGB: "500" };
      const created = await browser.post("/shares", fields);
      assert.equal(created.status, 303);
      const { body } = await browser.get(created.location ?? "");
      assert.match(body, /Warning: .*500 GB/);
    });
  });
});

/** The texts of the edit page about turning Time Machine off and on. */
const TURN_OFF =
  /Turning Time Machine off closes all connections[^<]*running backup is interrupted/;
const TURN_ON = /Turning Time Machine on disconnects nobody/;

const endless: Share = { ...media, name: "Mac", path: "mac", readOnly: false, timeMachine: true };
const withEndless: Config = { ...config, shares: [data, endless] };

/** The stored Time Machine fields of a share. */
const timeMachineOf = async (web: TestWeb, name: string) => {
  const { timeMachine, timeMachineGB } = (await share(web, name)) ?? {};
  return { timeMachine, timeMachineGB };
};

describe("Time Machine on the edit page", () => {
  const states = [
    ["off", config, "Data", false, ""],
    ["on", withEndless, "Mac", true, ""],
    ["on with a limit", withMac, "Mac", true, "500"],
  ] as const;
  for (const [state, initial, name, on, limit] of states) {
    it(`shows the fields and texts of a share with it ${state}`, async () => {
      await start(async (browser) => {
        const { body } = await browser.get(`/shares/${name}/edit`);
        assert.equal(/name="timeMachine"[^>]* checked>/.test(body), on);
        assert.ok(body.includes(`name="timeMachineGB" type="text" value="${limit}"`));
        assert.match(body, /name="readOnly"/);
        assert.equal(TURN_OFF.test(body), on);
        assert.equal(TURN_ON.test(body), !on);
        assert.equal(/A new limit disconnects nobody/.test(body), on);
        assert.match(body, /When a share becomes read-only/);
        assert.doesNotMatch(body, /nothing else|This cannot be changed later|undefined/);
      }, initial);
    });

    it(`keeps a share with it ${state} as it is when the page is saved`, async () => {
      await start(async (browser, web) => {
        const url = `/shares/${name}/edit`;
        const shown = formFields((await browser.get(url)).body, url);
        assert.equal((await browser.post(url, shown)).status, 303);
        assert.deepEqual(
          await share(web, name),
          initial.shares.find((s) => s.name === name),
        );
        assert.ok(!web.service.commands().includes("share-disconnect"));
      }, initial);
    });
  }

  const off = {};
  const endlessOn = { timeMachine: "on", timeMachineGB: "" };
  const limited = { timeMachine: "on", timeMachineGB: "250" };
  const changes = [
    ["off", "on", config, "Data", endlessOn, true, undefined, false],
    ["off", "on with a limit", config, "Data", limited, undefined, 250, false],
    ["on", "off", withEndless, "Mac", off, undefined, undefined, true],
    ["on", "on with a limit", withEndless, "Mac", limited, undefined, 250, false],
    ["on with a limit", "off", withMac, "Mac", off, undefined, undefined, true],
    ["on with a limit", "on with another", withMac, "Mac", limited, undefined, 250, false],
    ["on with a limit", "on without one", withMac, "Mac", endlessOn, true, undefined, false],
  ] as const;
  for (const [from, to, initial, name, fields, timeMachine, timeMachineGB, closes] of changes) {
    it(`changes a share from ${from} to ${to}`, async () => {
      await start(async (browser, web) => {
        await browser.get(`/shares/${name}/edit`);
        const changed = await browser.post(`/shares/${name}/edit`, fields);
        assert.equal(changed.status, 303);
        assert.deepEqual(await timeMachineOf(web, name), { timeMachine, timeMachineGB });
        assert.equal(web.service.commands().includes("share-disconnect"), closes);
      }, initial);
    });
  }

  it("gives a note for a new limit", async () => {
    await start(async (browser) => {
      await browser.get("/shares/Mac/edit");
      await browser.post("/shares/Mac/edit", limited);
      const { body } = await browser.get("/shares/Mac");
      assert.match(body, /Note: .*see the new size when they have reconnected/);
    }, withMac);
  });

  it("ignores a limit without the check mark", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/Data/edit");
      for (const timeMachineGB of ["5", "no-limit"]) {
        await browser.get("/shares/Data/edit");
        const sent = await browser.post("/shares/Data/edit", { timeMachineGB });
        assert.equal(sent.status, 303);
        assert.deepEqual(await timeMachineOf(web, "Data"), {
          timeMachine: undefined,
          timeMachineGB: undefined,
        });
      }
    });
  });

  it("takes a limit of only spaces as no limit", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/Mac/edit");
      const fields = { timeMachine: "on", timeMachineGB: "  " };
      assert.equal((await browser.post("/shares/Mac/edit", fields)).status, 303);
      assert.deepEqual(await timeMachineOf(web, "Mac"), {
        timeMachine: true,
        timeMachineGB: undefined,
      });
    }, withMac);
  });

  it("turns it off and makes the share read-only in one change", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/Mac/edit");
      const changed = await browser.post("/shares/Mac/edit", { readOnly: "on" });
      assert.equal(changed.status, 303);
      const stored = await share(web, "Mac");
      assert.equal(stored?.readOnly, true);
      assert.equal(stored?.timeMachineGB, undefined);
    }, withMac);
  });

  for (const timeMachineGB of ["0", "1.5", "no-limit", "off"]) {
    it(`refuses the limit ${timeMachineGB} next to the field, and keeps what was sent`, async () => {
      await start(async (browser, { service, store }) => {
        await browser.get("/shares/Mac/edit");
        const fields = { comment: "x", timeMachine: "on", timeMachineGB };
        const page = await browser.post("/shares/Mac/edit", fields);
        assert.equal(page.status, 422);
        assert.ok(errorAt(page.body, "timeMachineGB"));
        assert.ok(page.body.includes(`name="timeMachineGB" type="text" value="${timeMachineGB}"`));
        assert.match(page.body, /name="comment" type="text" value="x"/);
        assert.match(page.body, /name="timeMachine"[^>]* checked>/);
        assert.match(page.body, TURN_OFF);
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), withMac);
      }, withMac);
    });
  }

  it("refuses Read-only together with it at Read-only", async () => {
    await start(async (browser, { store }) => {
      await browser.get("/shares/Mac/edit");
      const fields = { readOnly: "on", timeMachine: "on", timeMachineGB: "500" };
      const page = await browser.post("/shares/Mac/edit", fields);
      assert.equal(page.status, 422);
      assert.match(errorAt(page.body, "readOnly") ?? "", /Turn Time Machine off first/);
      assert.match(page.body, /name="readOnly"[^>]* checked>/);
      assert.deepEqual(await store.load(), withMac);
    }, withMac);
  });

  // The check mark that is sent differs from the stored share, so the text must not follow it.
  const refusals = [
    ["a read-only share", { ...data, readOnly: true }, 422, /is read-only/],
    ["the folder of another share", data, 409, /share &#39;Inside&#39;/],
  ] as const;
  for (const [what, target, status, reason] of refusals) {
    it(`refuses it for ${what} at the check mark`, async () => {
      const inside: Share = { ...media, name: "Inside", path: "files/data/inside" };
      const initial: Config = { ...config, shares: status === 409 ? [target, inside] : [target] };
      await start(async (browser, { service, store }) => {
        await browser.get("/shares/Data/edit");
        const fields = { timeMachine: "on", ...(target.readOnly ? { readOnly: "on" } : {}) };
        const page = await browser.post("/shares/Data/edit", fields);
        assert.equal(page.status, status);
        assert.match(errorAt(page.body, "timeMachine") ?? "", reason);
        assert.match(page.body, /name="timeMachine"[^>]* aria-invalid="true" checked>/);
        assert.match(page.body, TURN_ON);
        assert.doesNotMatch(page.body, TURN_OFF);
        assert.deepEqual(service.calls, []);
        assert.deepEqual(await store.load(), initial);
      }, initial);
    });
  }

  it("still says what turning it off does after a refused change without the check mark", async () => {
    await start(async (browser) => {
      await browser.get("/shares/Mac/edit");
      const page = await browser.post("/shares/Mac/edit", { comment: "100 %" });
      assert.equal(page.status, 422);
      assert.doesNotMatch(page.body, /name="timeMachine"[^>]* checked>/);
      assert.match(page.body, TURN_OFF);
      assert.doesNotMatch(page.body, TURN_ON);
    }, withMac);
  });
});

describe("a Time Machine share on the other pages", () => {
  it("says on its page when nobody has read/write access, for as long as it is true", async () => {
    await start(async (browser) => {
      const needs = /A Mac needs an enabled user with read\/write access to back up\./;
      // With nobody in the list, the sentence is the one for an empty list.
      const empty =
        /Nobody has access to this share yet\. A Mac needs read\/write access to back up\./;
      assert.match((await browser.get("/shares/Mac")).body, empty);
      const read = await browser.post("/shares/Mac/access", { user: "alice", level: "r" });
      assert.equal(read.status, 303);
      const readers = (await browser.get("/shares/Mac")).body;
      assert.match(readers, /id="read-alice" aria-pressed="true"/);
      assert.match(readers, needs);
      await browser.post("/shares/Mac/access", { user: "alice", level: "rw" });
      assert.doesNotMatch((await browser.get("/shares/Mac")).body, needs);
    }, withMac);
  });

  // In this configuration, tv is disabled.
  it("does not count a disabled user with read/write access", async () => {
    const needs = /A Mac needs an enabled user with read\/write access to back up\./;
    const onlyDisabled: Config = {
      ...config,
      shares: [data, { ...mac, access: [{ user: "tv", level: "rw" }] }],
    };
    await start(async (browser) => {
      assert.match((await browser.get("/shares/Mac")).body, needs);
      await browser.post("/shares/Mac/access", { user: "alice", level: "rw" });
      const page = (await browser.get("/shares/Mac")).body;
      assert.match(page, /id="write-tv" aria-pressed="true"/);
      assert.doesNotMatch(page, needs);
    }, onlyDisabled);
  });

  it("is on the list and on the page of the share", async () => {
    await start(async (browser) => {
      const list = (await browser.get("/shares")).body;
      assert.equal(list.split("Time Machine, 500 GB").length, 2);
      const page = (await browser.get("/shares/Mac")).body;
      assert.match(page, /<dt>Time Machine<\/dt><dd>Backups up to 500 GB<\/dd>/);
      assert.match(page, /<option value="rw" selected>/);
      assert.match(page, /A Mac needs read\/write access to back up\./);
      const ordinary = (await browser.get("/shares/Data")).body;
      assert.doesNotMatch(ordinary, /Time Machine|<option value="rw" selected>/);
    }, withMac);
  });
});

describe("a Time Machine share without a limit", () => {
  it("is shown as a Time Machine share on the list and on its page", async () => {
    await start(async (browser) => {
      const list = (await browser.get("/shares")).body;
      assert.match(list, /<span class="tag">Time Machine<\/span>/);
      const page = (await browser.get("/shares/Mac")).body;
      assert.match(page, /<dt>Time Machine<\/dt><dd>Backups without a size limit<\/dd>/);
      assert.match(page, /<option value="rw" selected>/);
      assert.match(page, /A Mac needs read\/write access to back up\./);
      assert.doesNotMatch(list + page, /undefined/);
    }, withEndless);
  });
});

describe("the page of a share", () => {
  it("is linked from the list, and shows the details and who has access", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/shares")).body, /<a href="\/shares\/Data">Data<\/a>/);
      const { status, body } = await browser.get("/shares/Data");
      assert.equal(status, 200);
      assert.match(body, /<title>Share Data - Sambadrome<\/title>/);
      assert.match(body, /<h1>Data<\/h1>/);
      assert.match(body, /<dt>Folder<\/dt><dd class="mono">\/shares\/files\/data<\/dd>/);
      assert.match(body, /<dt>Comment<\/dt><dd>Shared files<\/dd>/);
      assert.match(body, /<dt>In the list of shares<\/dt><dd>Visible<\/dd>/);
      assert.match(body, /<dt>Writing<\/dt><dd>Allowed<\/dd>/);
      assert.match(body, /id="write-alice" aria-pressed="true"/);
      assert.match(body, /tv<\/a><span class="tag warn">Disabled<\/span>/);
      assert.match(body, /id="read-tv" aria-pressed="true"/);
      assert.doesNotMatch(body, /nobody can write to it now/);
    });
  });

  it("says when nobody has access, and when nobody can write", async () => {
    await start(async (browser) => {
      const empty = await browser.get("/shares/Media");
      assert.match(empty.body, /Nobody has access to this share yet\./);
      assert.match(empty.body, /<dt>Comment<\/dt><dd>None<\/dd>/);
      assert.match(empty.body, /<dt>In the list of shares<\/dt><dd>Hidden<\/dd>/);
      assert.match(empty.body, /<dt>Writing<\/dt><dd>Nobody, the share is read-only<\/dd>/);
    });
    const readOnly = { ...config, shares: [{ ...data, readOnly: true }] };
    await start(async (browser) => {
      const { body } = await browser.get("/shares/Data");
      assert.match(body, /<span class="tag">Read-only<\/span> The share is read-only/);
      assert.match(body, /nobody can write to it now\./);
    }, readOnly);
  });

  it("is found in any case, and gives 404 for an unknown share", async () => {
    await start(async (browser) => {
      assert.match((await browser.get("/shares/data")).body, /<h1>Data<\/h1>/);
      for (const url of ["/shares/Nope", "/shares/Nope/edit", "/shares/Nope/delete"]) {
        assert.equal((await browser.get(url)).status, 404, url);
      }
    });
  });

  it("warns about a backup that Samba does not count, also after a refused change", async () => {
    await start(
      async (browser, { service }) => {
        // Windows does not allow < in a name.
        const windows = process.platform === "win32";
        const name = windows ? "Mac.backupbundle" : "<b>.backupbundle";
        const shown = windows ? name : "&lt;b&gt;.backupbundle";
        const bands = join(service.sharesDir, "mac", name, "bands");
        await mkdir(bands, { recursive: true });
        await writeFile(join(bands, "0"), "");
        const warning = `the limit does not work for the backup <span class="mono">${shown}</span>`;
        const page = await browser.get("/shares/Mac");
        assert.equal(page.status, 200);
        assert.ok(page.body.includes(warning), page.body);
        const refused = await browser.post("/shares/Mac/access", {
          user: "alice",
          level: "r",
          revision: "3",
        });
        assert.equal(refused.status, 409);
        assert.ok(refused.body.includes(warning), refused.body);
        const other = await browser.get("/shares/Data");
        assert.doesNotMatch(other.body, /the limit does not work/);
      },
      { ...config, shares: [data, mac] },
    );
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

  it("has labelled options and can be cancelled", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/Data/edit");
      assertOptions(body);
      assert.match(body, /<a href="\/shares\/Data" class="btn">Cancel<\/a>/);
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
      assert.match(
        page.body,
        /<small class="err" id="comment-error">The comment must not contain any of/,
      );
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
      assert.match(
        page.body,
        /Samba(?:'|&#39;)s configuration check \(testparm\) refused the new smb\.conf/,
      );
      assert.match(page.body, /<details>.*<code>testparm rejected smb\.conf: bad line<\/code>/s);
      assert.match(page.body, /value="New"/);
      assert.deepEqual(content(await store.load()), content(config));
    });
  });
});

/** Makes the folder of Data with a file of 5 bytes, as a share that is in use has one. */
async function dataFolder(web: TestWeb): Promise<string> {
  const folder = join(web.service.sharesDir, "files", "data");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "file"), "12345");
  return folder;
}

const SET_ASIDE = "files/.sambadrome-deleting-abc123";

describe("deleting a share", () => {
  it("asks first, and says that the folder is deleted and how much it holds", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      assert.match(
        (await browser.get("/shares/Data")).body,
        /<a href="\/shares\/Data\/delete" class="btn danger" aria-label="Delete the share">Delete<\/a>/,
      );
      const { status, body } = await browser.get("/shares/Data/delete");
      assert.equal(status, 200);
      assert.match(body, /<h1>Delete share Data\?<\/h1>/);
      assert.match(
        body,
        /The folder <span class="mono">\/shares\/files\/data<\/span> and the files in it are deleted for good, unless you uncheck the box below\./,
      );
      assert.match(body, /The folder holds 1 file, 5 bytes\./);
      assert.match(body, /<label for="deleteFiles">Also delete the folder and all files in it</);
      assert.match(body, /<input type="checkbox" id="deleteFiles"[^>]* checked>/);
      assert.match(body, /Delete the share<span class="with-files"> and its files<\/span>/);
      assert.match(body, /<label for="confirmName">Type the name of the share to confirm<\/label>/);
      // Hidden without the box checked, so it must not stop the form from being sent.
      assert.doesNotMatch(body, /<input id="confirmName"[^>]* required/);
      assert.match(body, /<a href="\/shares\/Data" class="btn">Cancel<\/a>/);
      assert.deepEqual(await web.store.load(), config);
    });
  });

  it("names the box as the edit page does", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      const { body } = await browser.get("/shares/Data/delete");
      const label = /<label for="deleteFiles">(.*?)<\/label>/.exec(body)?.[1];
      assert.ok(label);
      const edit = (await browser.get("/shares/Data/edit")).body;
      assert.ok(edit.includes(`uncheck &quot;${label}&quot; when you delete it`), edit);
    });
  });

  const BACKUPS =
    /<p>There are Time Machine backups in the folder\. They are deleted too, unless you uncheck the box below\.<\/p>/;

  it("says that there are backups in the folder, also after an error", async () => {
    await start(async (browser, web) => {
      const folder = await dataFolder(web);
      assert.doesNotMatch((await browser.get("/shares/Data/delete")).body, BACKUPS);

      await mkdir(join(folder, "Mac.backupbundle"));
      assert.match((await browser.get("/shares/Data/delete")).body, BACKUPS);

      const fields = { deleteFiles: "on", confirmName: "data" };
      const refused = await browser.post("/shares/Data/delete", fields);
      assert.equal(refused.status, 422);
      assert.match(refused.body, BACKUPS);
    });
  });

  it("says that there are backups after Time Machine was turned off", async () => {
    await start(async (browser, web) => {
      const folder = await dataFolder(web);
      await editShare(web.service, { name: "Data", timeMachine: {} });
      await mkdir(join(folder, "Mac.sparsebundle"));
      await editShare(web.service, { name: "Data", timeMachine: false });
      assert.match((await browser.get("/shares/Data/delete")).body, BACKUPS);
    });
  });

  it("is shown without the backups when the disk of the storage does not answer", async () => {
    await start(async (browser, web) => {
      const folder = await dataFolder(web);
      await mkdir(join(folder, "Mac.sparsebundle"));
      // The same disk as the page has to ask: the folder of the storage.
      const never = () => new Promise<never>(() => {});
      await askDisk(web.service.sharesDir, "never answered", never, 10);
      const { status, body } = await browser.get("/shares/Data/delete");
      assert.equal(status, 200);
      assert.match(body, /The folder holds 1 file, 5 bytes\./);
      assert.doesNotMatch(body, BACKUPS);
    });
  });

  it("offers nothing to delete when the folder does not exist", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/Data/delete");
      assert.match(body, /does not exist, so there are no files to delete\./);
      assert.doesNotMatch(body, /deleteFiles|confirmName/);
    });
  });

  it("says why in place of the box when another share uses the folder", async () => {
    const inner: Share = { ...media, name: "Inner", path: "files/data/inner" };
    await start(
      async (browser, web) => {
        await dataFolder(web);
        const { body } = await browser.get("/shares/Data/delete");
        assert.match(body, /Sambadrome cannot delete them, because the share &#39;Inner&#39; uses/);
        assert.doesNotMatch(body, /deleteFiles|confirmName|The folder holds/);

        // A form that has the box all the same is refused, and the share is still there.
        const refused = await browser.post("/shares/Data/delete", {
          deleteFiles: "on",
          confirmName: "Data",
        });
        assert.equal(refused.status, 409);
        assert.match(refused.body, /so the files of &#39;Data&#39; cannot be deleted/);
        assert.deepEqual(web.service.commands(), []);

        // The share alone can still be deleted.
        await browser.get("/shares/Data/delete");
        assert.equal((await browser.post("/shares/Data/delete")).status, 303);
        assert.deepEqual(web.service.commands(), ["apply", "share-disconnect"]);
      },
      { ...config, shares: [data, inner] },
    );
  });

  it("deletes the files when the box is checked and the name is right", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      web.service.output("share-setaside", `${SET_ASIDE}\n`);
      await browser.get("/shares/Data/delete");
      const deleted = await browser.post("/shares/Data/delete", {
        deleteFiles: "on",
        confirmName: "Data",
      });
      assert.equal(deleted.status, 303);
      assert.deepEqual(
        web.service.calls.map((call) => call.args.join(" ")),
        [
          "apply",
          "share-disconnect Data",
          "share-setaside shares files/data",
          `share-purge shares ${SET_ASIDE}`,
        ],
      );
      const { body } = await browser.get("/shares");
      assert.match(body, /Share &#39;Data&#39; was deleted, and so were its files\./);
      const entries = await web.audit.read();
      assert.deepEqual(
        entries.filter((entry) => entry.action === "share.del").map((entry) => entry.files),
        ["deleted", "deleting"],
      );
    });
  });

  it("deletes nothing when the name is wrong or empty", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      await browser.get("/shares/Data/delete");
      for (const confirmName of ["", "data", "Data ", "Media"]) {
        const page = await browser.post("/shares/Data/delete", {
          deleteFiles: "on",
          confirmName,
        });
        assert.equal(page.status, 422, confirmName);
        assert.match(page.body, /<input type="checkbox" id="deleteFiles"[^>]* checked>/);
        assert.match(
          page.body,
          /<small class="err" id="confirmName-error">Type &#39;Data&#39; exactly/,
        );
        assert.ok(page.body.includes(`name="confirmName" type="text" value="${confirmName}"`));
      }
      assert.deepEqual(web.service.commands(), []);
      assert.deepEqual(await web.store.load(), config);
      assert.deepEqual(
        (await web.audit.read()).filter((entry) => entry.action === "share.del"),
        [],
      );
    });
  });

  it("leaves the box unchecked after an error when it was sent unchecked", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      await browser.get("/shares/Data/delete");
      const stale = await browser.post("/shares/Data/delete", { revision: "3" });
      assert.equal(stale.status, 409);
      assert.match(stale.body, /<input type="checkbox" id="deleteFiles"[^>]*>/);
      assert.doesNotMatch(stale.body, /<input type="checkbox" id="deleteFiles"[^>]* checked/);
      assert.deepEqual(await web.store.load(), config);
    });
  });

  it("keeps the files when a name is typed without the box", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      await browser.get("/shares/Data/delete");
      const deleted = await browser.post("/shares/Data/delete", { confirmName: "Data" });
      assert.equal(deleted.status, 303);
      assert.deepEqual(web.service.commands(), ["apply", "share-disconnect"]);
      const { body } = await browser.get("/shares");
      assert.match(body, /Share &#39;Data&#39; was deleted\. Its files are kept\./);
      assert.equal((await web.audit.read())[0]?.files, "kept");
    });
  });

  it("warns when the files were kept or only partly deleted", async () => {
    for (const [command, message, files] of [
      [
        "share-setaside",
        /Share &#39;Data&#39; was deleted\. Its files are kept\.[\s\S]*Warning: the files in \/shares\/files\/data were kept: busy/,
        "kept",
      ],
      [
        "share-purge",
        /was deleted, but not all of its files\.[\s\S]*Warning: not all files were deleted\. What is left is in \/shares\/files\/\.sambadrome-deleting-abc123/,
        "partly",
      ],
    ] as const) {
      await start(async (browser, web) => {
        await dataFolder(web);
        web.service.output("share-setaside", `${SET_ASIDE}\n`);
        web.service.fail(command, 1, "busy");
        await browser.get("/shares/Data/delete");
        const fields = { deleteFiles: "on", confirmName: "Data" };
        assert.equal((await browser.post("/shares/Data/delete", fields)).status, 303);
        assert.match((await browser.get("/shares")).body, message);
        assert.equal((await web.audit.read())[0]?.files, files);
      });
    }
  });

  it("warns once when the audit log cannot be written", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      web.service.output("share-setaside", `${SET_ASIDE}\n`);
      await browser.get("/shares/Data/delete");
      await rm(web.audit.file, { force: true });
      await mkdir(web.audit.file);
      const fields = { deleteFiles: "on", confirmName: "Data" };
      assert.equal((await browser.post("/shares/Data/delete", fields)).status, 303);
      const { body } = await browser.get("/shares");
      assert.equal(body.split("Warning: the audit log could not be written:").length - 1, 1);
      // Both lines were tried, the one before the deletion and the outcome.
      assert.equal(web.log().split("audit log could not be written").length - 1, 2);
    });
  });

  it("refuses an old page and a wrong CSRF token before any file is touched", async () => {
    await start(async (browser, web) => {
      await dataFolder(web);
      await browser.get("/shares/Data/delete");
      const fields = { deleteFiles: "on", confirmName: "Data" };
      const expired = await browser.post("/shares/Data/delete", { ...fields, _csrf: "wrong" });
      assert.equal(expired.status, 403);
      await browser.get("/shares/Data/delete");
      const stale = await browser.post("/shares/Data/delete", { ...fields, revision: "3" });
      assert.equal(stale.status, 409);
      assert.match(stale.body, /<input type="checkbox" id="deleteFiles"[^>]* checked>/);
      assert.match(stale.body, /<a href="\/shares\/Data\/delete">Reload the page<\/a>/);
      assert.deepEqual(web.service.commands(), []);
      assert.deepEqual(await web.store.load(), config);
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

/** The headers htmx sends with a click in the access list. */
const htmx = { "hx-request": "true", "hx-target": "access" };

describe("the access list", () => {
  it("has a pair of buttons and a button to remove for each user, and a form for the others", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/Data");
      // The type, whether it is pressed, the accessible name and the text.
      const pair = (id: string) =>
        new RegExp(
          `<button type="(\\w+)" id="${id}" aria-pressed="(\\w+)" aria-label="(.*?)">(.*?)</button>`,
        )
          .exec(body)
          ?.slice(1);
      assert.deepEqual(pair("read-alice"), ["submit", "false", "Read for alice", "Read"]);
      assert.deepEqual(pair("write-alice"), [
        "button",
        "true",
        "Read/write for alice",
        "Read/write",
      ]);
      assert.deepEqual(pair("read-tv"), ["button", "true", "Read for tv", "Read"]);
      assert.deepEqual(pair("write-tv"), ["submit", "false", "Read/write for tv", "Read/write"]);
      assert.match(body, /role="group" aria-label="Access for alice">/);
      const button = (id: string) => new RegExp(`id="${id}"[^>]*>(.*?)</button>`).exec(body)?.[1];
      for (const [id, user] of [
        ["remove-alice", "alice"],
        ["remove-tv", "tv"],
      ]) {
        assert.equal(button(id), "Remove");
        const label = new RegExp(`id="${id}"[^>]*aria-label="(.*?)"`).exec(body)?.[1] ?? "";
        assert.ok(
          label.startsWith("Remove"),
          `${id}: label "${label}" starts with the visible text`,
        );
        assert.ok(label.includes(user), `${id}: label "${label}" names the user`);
      }
      const levels = [...body.matchAll(/name="user" value="(.*?)">\s*<input[^>]* value="(.*?)">/g)];
      assert.deepEqual(
        levels.map((match) => match.slice(1)),
        [
          ["alice", "r"],
          ["tv", "rw"],
        ],
      );
      const options = [...body.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((match) => match[1]);
      assert.deepEqual(options, ["bob", "Read", "Read/write"]);
    });
  });

  it("is replaced by htmx, which also works with JavaScript turned off", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/Data");
      const section = /<section id="access"[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
      for (const attribute of [
        'hx-target="#access"',
        'hx-select="#access"',
        'hx-swap="outerHTML"',
        'hx-select-oob="#messages:innerHTML"',
        'hx-sync="this:drop"',
      ]) {
        assert.ok(section.includes(attribute), attribute);
      }
      const forms = [...section.matchAll(/<form[^>]* action="([^"]*)" hx-post="([^"]*)"/g)];
      assert.equal(forms.length, 5);
      for (const [, action, post] of forms) assert.equal(action, post);
      // Nothing outside the section may send the revision, as it is not replaced.
      assert.equal(section.split('name="revision"').length, body.split('name="revision"').length);
    });
  });

  it("says when there is nobody to give access to", async () => {
    const everyone = [...data.access, { user: "bob", level: "r" as const }];
    await start(
      async (browser) => {
        const { body } = await browser.get("/shares/Data");
        assert.match(body, /All users have access to this share\./);
        assert.doesNotMatch(body, /<select/);
      },
      { ...config, shares: [{ ...data, access: everyone }] },
    );
    await start(
      async (browser) => {
        const { body } = await browser.get("/shares/Media");
        assert.match(body, /There are no users yet\./);
        assert.match(body, /href="\/users\/_new"/);
      },
      { ...config, shares: [media], users: [] },
    );
  });

  it("gives, raises, lowers and removes access, each at once", async () => {
    await start(async (browser, web) => {
      const steps = [
        ["", { user: "bob", level: "r" }, "User 'bob' has read access to 'Data'.", ["apply"]],
        ["", { user: "bob", level: "rw" }, "read/write access to 'Data'.", ["apply"]],
        ["", { user: "bob", level: "r" }, "has read access", ["apply", "user-disconnect"]],
        ["/remove", { user: "bob" }, "has no access to 'Data'.", ["apply", "user-disconnect"]],
      ] as const;
      await browser.get("/shares/Data");
      for (const [path, fields, message, commands] of steps) {
        web.service.calls.length = 0;
        const changed = await browser.post(`/shares/Data/access${path}`, fields, htmx);
        assert.equal(changed.status, 303);
        assert.equal(changed.location, "/shares/Data");
        assert.deepEqual(web.service.commands(), commands);
        const level = "level" in fields ? fields.level : undefined;
        const { access = [] } = (await share(web, "Data")) ?? {};
        assert.equal(access.find((entry) => entry.user === "bob")?.level, level);
        // The browser follows the redirect with the headers of htmx.
        const page = await browser.get("/shares/Data", htmx);
        assert.ok(page.body.replaceAll("&#39;", "'").includes(message), message);
        assert.equal(page.headers["hx-retarget"], undefined);
        // Only a note or a warning makes the page scroll up to the messages.
        const raised = fields === steps[1][1];
        assert.equal(page.body.includes("Note: clients that are already connected"), raised);
        assert.equal(page.headers["hx-reswap"], raised ? "outerHTML show:window:top" : undefined);
      }
    });
  });

  it("refuses an old page, and keeps its revision", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/Data");
      await addUser(web.service, { name: "eve", password: "secret123" });
      for (const path of ["access", "access/remove"]) {
        const page = await browser.post(
          `/shares/Data/${path}`,
          { user: "alice", level: "r" },
          htmx,
        );
        assert.equal(page.status, 409);
        assert.match(page.body, /<a href="\/shares\/Data">Reload the page<\/a>/);
        assert.equal(page.headers["hx-reswap"], "outerHTML show:window:top");
        assert.equal(page.headers["hx-retarget"], undefined);
        assert.equal(browser.revision, "4");
      }
      assert.deepEqual((await share(web, "Data"))?.access, data.access);
    });
  });

  it("is rolled back when testparm refuses it, and can be tried again", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data");
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const fields = { user: "bob", level: "r" };
      const page = await browser.post("/shares/Data/access", fields, htmx);
      assert.equal(page.status, 500);
      assert.match(
        page.body,
        /The change was not made\. Samba(?:'|&#39;)s configuration check \(testparm\) refused the new smb\.conf/,
      );
      assert.match(page.body, /<details>.*<code>testparm rejected smb\.conf: bad line<\/code>/s);
      assert.deepEqual(content(await store.load()), content(config));
      service.succeed("apply");
      assert.equal((await browser.post("/shares/Data/access", fields, htmx)).status, 303);
    });
  });

  it("refuses another level and an unknown user or share", async () => {
    await start(async (browser, { service, store }) => {
      await browser.get("/shares/Data");
      const level = await browser.post("/shares/Data/access", { user: "bob", level: "admin" });
      assert.equal(level.status, 422);
      assert.match(
        level.body,
        /<small class="err" id="level-error">The access level must be r or rw\./,
      );
      const fields = { user: "nobody", level: "r" };
      const user = await browser.post("/shares/Data/access", fields, htmx);
      assert.equal(user.status, 404);
      assert.equal((await browser.post("/shares/Nope/access", fields)).status, 404);
      assert.deepEqual(service.calls, []);
      assert.deepEqual(await store.load(), config);
    });
  });

  it("replaces the whole page with an error page, which has no access list", async () => {
    await start(async (browser, { service }) => {
      const assertWhole = (headers: Record<string, unknown>) => {
        assert.equal(headers["hx-retarget"], "main");
        assert.equal(headers["hx-reselect"], "main");
        assert.equal(headers["hx-reswap"], "outerHTML show:window:top");
      };
      await browser.get("/shares/Data");
      const expired = await browser.post("/shares/Data/access", { _csrf: "" }, htmx);
      assert.equal(expired.status, 403);
      assertWhole(expired.headers);
      await browser.get("/shares/Data");
      await deleteShare(service, { name: "Data" });
      const gone = await browser.post("/shares/Data/access/remove", { user: "tv" }, htmx);
      assert.equal(gone.status, 409);
      assert.match(gone.body, /have been changed since this page was opened/);
      assertWhole(gone.headers);
    });
  });
});

describe("htmx", () => {
  it("is told to show the answers that refuse a change", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/");
      const text = /<meta name="htmx-config" content='(.*?)'>/.exec(body)?.[1] ?? "";
      assert.deepEqual(JSON.parse(text).responseHandling, [
        { code: "204", swap: false },
        { code: "[23]..", swap: true },
        { code: "[45]..", swap: true, error: true },
      ]);
    });
  });
});

describe("a share in another storage", () => {
  const films: Share = { ...data, name: "Films", path: "films", storage: "media" };
  const withFilms: Config = { ...config, shares: [films] };
  const folder = /<span class="mono">\/storage\/media\/films<\/span>|>\/storage\/media\/films</;
  const pages = ["/shares", "/shares/Films", "/shares/Films/edit", "/shares/Films/delete"];

  /** Mounts "media", with one file in the folder of the share. "shares" has two in the same path. */
  async function mountMedia(web: TestWeb): Promise<void> {
    const dir = join(web.dir, "media");
    web.service.storages = [...web.service.storages, { name: "media", dir }];
    await mkdir(join(dir, "films"), { recursive: true });
    await writeFile(join(dir, "films", "file"), "12345");
    await mkdir(join(web.service.sharesDir, "films"), { recursive: true });
    for (const name of ["a", "b"]) {
      await writeFile(join(web.service.sharesDir, "films", name), "1234567890");
    }
  }

  it("is shown with its folder, and the delete page counts that folder", async () => {
    await start(async (browser, web) => {
      await mountMedia(web);
      for (const url of pages) {
        const { status, body } = await browser.get(url);
        assert.equal(status, 200, url);
        assert.match(body, folder, url);
        assert.doesNotMatch(body, /\/shares\/films/, url);
      }
      const { body } = await browser.get("/shares/Films/delete");
      assert.match(body, /The folder holds 1 file, 5 bytes\./);
      assert.match(body, /Everything in \/storage\/media\/films is deleted for good\./);

      // The edit form that comes back with an error has the folder too.
      await browser.get("/shares/Films/edit");
      const stale = await browser.post("/shares/Films/edit", { revision: "3" });
      assert.equal(stale.status, 409);
      assert.match(stale.body, folder);
    }, withFilms);
  });

  it("is still shown when the storage is gone, and its files cannot be deleted", async () => {
    await start(async (browser) => {
      for (const url of pages) {
        const { status, body } = await browser.get(url);
        assert.equal(status, 200, url);
        assert.match(body, folder, url);
      }
      const { body } = await browser.get("/shares/Films/delete");
      assert.match(
        body,
        /Sambadrome cannot delete them, because nothing is mounted at \/storage\/media/,
      );
      assert.doesNotMatch(body, /deleteFiles|confirmName|The folder holds/);
    }, withFilms);
  });
});

/** The radio buttons of the form, in their order. */
const radios = (body: string) =>
  [...body.matchAll(/<input type="radio"[^>]*>/g)].map(([input]) => input);

/** What the hint of a storage says, without the markup. */
const storageHint = (body: string, name: string) =>
  new RegExp(`id="hint-in-${name}">(.*?)</small>`).exec(body)?.[1]?.replace(/<[^>]*>/g, "");

/** Mounts another storage beside those of the test. */
function mount(web: TestWeb, name: string): void {
  web.service.storages = [...web.service.storages, { name, dir: join(web.dir, name) }];
}

describe("a new share with one storage", () => {
  it("has no choice, and shows the folder of /shares", async () => {
    await start(async (browser) => {
      const { body } = await browser.get("/shares/_new");
      assert.doesNotMatch(body, /name="storage"|type="radio"/);
      assert.match(body, /<span id="path-prefix">\/shares\/<\/span>/);
    });
  });

  it("shows the folder of another storage when that is the only one", async () => {
    await start(
      async (browser, web) => {
        web.service.storages = [{ name: "files", dir: join(web.dir, "files") }];
        const { body } = await browser.get("/shares/_new");
        assert.doesNotMatch(body, /name="storage"|type="radio"/);
        assert.match(body, /<span id="path-prefix">\/storage\/files\/<\/span>/);
        const created = await browser.post("/shares", { name: "New" });
        assert.equal(created.status, 303);
        assert.equal((await share(web, "New"))?.storage, "files");
      },
      { ...config, shares: [] },
    );
  });
});

describe("a new share with several storages", () => {
  it("has a required choice with the folder and free space of each, and none is chosen", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      web.service.freeBytes = async (folder) =>
        folder === web.service.sharesDir ? 1_800_000_000_000 : 512_000_000_000;
      const { body } = await browser.get("/shares/_new");
      assert.match(body, /role="radiogroup" aria-labelledby="storage-label">/);
      const found = radios(body);
      assert.equal(found.length, 2);
      for (const input of found) {
        assert.match(input, / name="storage" .* required /);
        assert.doesNotMatch(input, / checked| disabled/);
      }
      assert.match(body, /<label for="in-media">media<\/label>/);
      assert.equal(storageHint(body, "shares"), "/shares, 1.8 TB free");
      assert.equal(storageHint(body, "media"), "/storage/media, 512 GB free");
      assert.doesNotMatch(body, /path-prefix/);
      assert.match(body, /In the storage that you choose, such as data or media\/films\./);
      assert.equal(formFields(body, "/shares").storage, undefined);
    });
  });

  it("shows an error at the choice without a valid one, and keeps what was typed", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      await browser.get("/shares/_new");
      const typed = { name: "New", path: "some/folder", comment: "Text" };
      for (const [storage, reason] of [
        ["", /There are several storages, .*: shares, media\./],
        ["nothing", /There is no such storage\. .*: shares, media\./],
      ] as const) {
        const page = await browser.post("/shares", { ...typed, storage });
        assert.equal(page.status, 422);
        const error = /<small class="err" id="storage-error">(.*?)<\/small>/.exec(page.body)?.[1];
        assert.match(error ?? "", reason);
        assert.equal(page.body.split(error ?? "").length, 2, "only at the choice");
        assert.match(page.body, /aria-describedby="storage-error" aria-invalid="true"/);
        const kept = formFields(page.body, "/shares");
        assert.deepEqual([kept.name, kept.path, kept.comment], Object.values(typed));
      }
      // As a browser sends it without a choice: with no field at all.
      assert.equal((await browser.post("/shares", typed)).status, 422);
      assert.equal(await share(web, "New"), undefined);
      assert.deepEqual(web.service.commands(), []);
    });
  });

  it("is stored with the chosen one, which stays chosen after another error", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      await browser.get("/shares/_new");
      const refused = await browser.post("/shares", { name: "a b", storage: "media" });
      assert.equal(refused.status, 422);
      assert.equal(formFields(refused.body, "/shares").storage, "media");
      const created = await browser.post("/shares", { name: "New", storage: "media" });
      assert.equal(created.status, 303);
      assert.equal((await share(web, "New"))?.storage, "media");
    });
  });

  it("says when the free space is not known", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      web.service.freeBytes = async () => {
        throw new Error("no answer");
      };
      const { body } = await browser.get("/shares/_new");
      assert.equal(storageHint(body, "media"), "/storage/media, free space not known");
    });
  });

  it("waits about a second for disks that never answer, not one for each", async () => {
    await start(async (browser, web) => {
      // Their own folders: a disk without an answer is not asked again.
      web.service.storages = [];
      mount(web, "slow");
      mount(web, "slower");
      web.service.freeBytes = () => new Promise<number>(() => {});
      const started = Date.now();
      const { body } = await browser.get("/shares/_new");
      const took = Date.now() - started;
      assert.ok(took < 1800, `${took} ms`);
      assert.equal(storageHint(body, "slow"), "/storage/slow, free space not known");
      assert.equal(storageHint(body, "slower"), "/storage/slower, free space not known");
    });
  });
});

describe("a new share and a disk that is probably not mounted", () => {
  const films: Share = { ...data, name: "Films", path: "films", storage: "media" };
  const withFilms: Config = { ...config, shares: [data, films] };

  /** The folders of the shares in these storages are missing. */
  function missing(web: TestWeb, ...names: string[]): void {
    const gone = web.service.storages.filter((storage) => names.includes(storage.name));
    web.service.folderMissing = async (dir) => gone.some((storage) => storage.dir === dir);
  }

  it("cannot be chosen, and is refused when it is sent all the same", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      missing(web, "media");
      const { body } = await browser.get("/shares/_new");
      const [shares, media] = radios(body);
      assert.doesNotMatch(shares ?? "", / disabled/);
      assert.match(media ?? "", / disabled>/);
      assert.equal(
        storageHint(body, "media"),
        "/storage/media. The disk is probably not mounted on the host, because the folders of all its shares are missing: Films. Mount it and restart the container. If you deleted the folders yourself, delete the shares.",
      );
      const page = await browser.post("/shares", { name: "New", storage: "media" });
      assert.equal(page.status, 409);
      assert.match(page.body, /role="alert"><strong>The disk of the storage &#39;media&#39;/);
      assert.equal(formFields(page.body, "/shares").storage, undefined);
      assert.equal(await share(web, "New"), undefined);
    }, withFilms);
  });

  it("closes the form when no other storage is left", async () => {
    await start(async (browser, web) => {
      mount(web, "media");
      missing(web, "shares", "media");
      const { status, body } = await browser.get("/shares/_new");
      assert.equal(status, 200);
      assert.doesNotMatch(body, /action="\/shares"/);
      assert.match(
        body,
        /<p role="alert">The disk of the storage &#39;shares&#39; \(\/shares\) is/,
      );
      assert.match(body, /The disk of the storage &#39;media&#39; \(\/storage\/media\) is/);
      assert.match(body, /<a href="\/shares" class="btn">Back to the shares<\/a>/);
    }, withFilms);
  });

  it("is said in place of the form when there is no storage at all", async () => {
    await start(async (browser, web) => {
      await browser.get("/shares/_new");
      web.service.storages = [];
      const sent = await browser.post("/shares", { name: "New" });
      assert.equal(sent.status, 409);
      assert.equal(await share(web, "New"), undefined);
      // The form that was sent says it once, not also in place of the form.
      assert.equal(sent.body.split("Nothing is mounted at /shares or below /storage").length, 2);
      assert.match(sent.body, /role="alert"><strong>Nothing is mounted at /);
      const { body } = await browser.get("/shares/_new");
      assert.doesNotMatch(body, /action="\/shares"/);
      assert.match(body, /<p role="alert">Nothing is mounted at \/shares or below \/storage, /);
      assert.match(body, /<a href="\/shares" class="btn">Back to the shares<\/a>/);
    });
  });
});

describe("a share that is not available", () => {
  const films: Share = { ...data, name: "Films", path: "films", storage: "media" };
  const withFilms: Config = { ...config, shares: [data, films] };

  for (const [what, prepare, reason] of [
    [
      "whose storage is gone",
      () => {},
      /^The storage &#39;media&#39; is gone: nothing is mounted at \/storage\/media\. .*up -d&#39;\.$/,
    ],
    [
      "whose disk is probably not mounted",
      (web: TestWeb) => {
        mount(web, "media");
        const dir = join(web.dir, "media");
        web.service.folderMissing = async (asked) => asked === dir;
      },
      /^The disk of the storage &#39;media&#39; \(\/storage\/media\) is probably not mounted on the host, .*: Films\. /,
    ],
  ] as const) {
    it(`is said in the list and on its page, ${what}`, async () => {
      await start(async (browser, web) => {
        prepare(web);
        const list = (await browser.get("/shares")).body;
        const rows = [...list.matchAll(/<tr><th scope="row">.*?<\/tr>/g)].map(([row]) => row);
        assert.doesNotMatch(rows[0] ?? "", /Not available/);
        assert.match(
          rows[1] ?? "",
          /<td class="end"><span class="tags"><span class="tag warn">Not available<\/span><\/span>/,
        );

        const message =
          /<div class="msg bad">.*?<p><strong>The share is not available\.<\/strong> (.*?)<\/p>/s;
        const page = (await browser.get("/shares/Films")).body;
        assert.match(message.exec(page)?.[1] ?? "", reason);
        assert.doesNotMatch((await browser.get("/shares/Data")).body, /not available/);
        // The access list works as usual, also on the page that comes back with an error.
        const refused = await browser.post("/shares/Films/access", { user: "bob", level: "x" });
        assert.match(message.exec(refused.body)?.[1] ?? "", reason);

        // The files cannot be deleted now, so the page does not say that they are.
        assert.match(
          page,
          /<h2>Delete the share<\/h2><p class="muted">Its files are kept, because they cannot be deleted while the share is not available\.<\/p>/,
        );
        assert.doesNotMatch(page, /Its files are deleted too/);
        assert.match((await browser.get("/shares/Data")).body, /Its files are deleted too/);

        const confirm = (await browser.get("/shares/Films/delete")).body;
        assert.match(confirm, /Sambadrome cannot delete them, because /);
        assert.doesNotMatch(confirm, /deleteFiles|confirmName/);
        const deleted = await browser.post("/shares/Films/delete");
        assert.equal(deleted.status, 303, deleted.body);
        assert.equal(await share(web, "Films"), undefined);
      }, withFilms);
    });
  }
});
