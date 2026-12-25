import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { emptyConfig, type Share } from "../../../src/config/schema.ts";
import { askDisk } from "../../../src/samba/disk.ts";
import { EMPTY_STATUS, SAMPLE_STATUS } from "../samba/status-sample.ts";
import { Browser, type TestWeb, withWeb } from "../web.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const HX = { "hx-request": "true" };

/** The page as the administrator reads it. */
const text = (body: string) =>
  body
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&#39;", "'")
    .replace(/\s+/g, " ");

/** The number on a card of the dashboard, such as "shares". */
const figure = (body: string, name: string) =>
  new RegExp(`id="fig-${name}"[\\s\\S]*?<b>(.*?)</b>`).exec(body)?.[1];

describe("navigation", () => {
  it("redirects /shares and /users to /login and shows no menu when logged out", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      for (const url of ["/shares", "/users"]) {
        const page = await browser.get(url);
        assert.equal(page.status, 303);
        assert.equal(page.location, "/login");
      }
      const login = await browser.get("/login");
      assert.doesNotMatch(login.body, /href="\/shares"/);
      assert.doesNotMatch(login.body, /href="\/users"/);
    });
  });

  it("marks the current page in the menu", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      for (const [url, other] of [
        ["/shares", "/users"],
        ["/users", "/shares"],
      ] as const) {
        const page = await browser.get(url);
        assert.equal(page.status, 200);
        assert.match(page.body, new RegExp(`<a href="${url}" aria-current="page">`));
        assert.match(page.body, new RegExp(`<a href="${other}">`));
        const query = await browser.get(`${url}?x=1`);
        assert.match(query.body, new RegExp(`<a href="${url}" aria-current="page">`));
      }
      const below = await browser.get("/users/_new");
      assert.match(below.body, /<a href="\/users" aria-current="true">/);
      const home = await browser.get("/");
      assert.match(home.body, /<a href="\/" aria-current="page">/);
      assert.equal(home.body.split("aria-current").length, 2, "only the dashboard is marked");
      assert.match(home.body, /Log out/);
    });
  });
});

describe("the bar at the top", () => {
  it("names the server when network discovery is on, and marks the password page", async () => {
    const env = { LAN_IP: "192.168.1.10", SERVER_NAME: "nas", DISCOVERY: "all" };
    for (const [options, name] of [
      [{ env }, true],
      [{}, false],
    ] as const) {
      await withWeb(async ({ app }) => {
        const browser = new Browser(app);
        await browser.logIn();
        const { body } = await browser.get("/account");
        assert.equal(body.includes('<span class="server muted">nas</span>'), name);
        assert.match(body, /<a href="\/account" aria-label="Change password" aria-current="page">/);
        assert.match(body, /<form method="post" action="\/logout">/);
      }, options);
    }
  });
});

describe("dashboard", () => {
  it("counts shares and users", async () => {
    await withWeb(async ({ app, store }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const empty = await browser.get("/");
      assert.equal(figure(empty.body, "shares"), "0");
      assert.equal(figure(empty.body, "users"), "0");
      assert.match(empty.body, /<a href="\/shares" class="fig" id="fig-shares">/);
      assert.match(empty.body, /<a href="\/users" class="fig" id="fig-users">/);

      const config = emptyConfig();
      config.users.push(
        { name: "alice", enabled: true, createdAt: NOW },
        { name: "bob", enabled: true, createdAt: NOW },
      );
      config.shares.push({
        name: "Data",
        path: "data",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [],
      });
      await store.save(config);
      const page = await browser.get("/");
      assert.equal(figure(page.body, "shares"), "1");
      assert.equal(figure(page.body, "users"), "2");
    });
  });

  it("shows the reason instead of a number when config.json cannot be used", async () => {
    await withWeb(async ({ app, dir }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await writeFile(join(dir, "config.json"), "{");
      const page = await browser.get("/");
      assert.equal(page.status, 500);
      assert.match(page.body, /is not valid JSON/);
      assert.doesNotMatch(page.body, /id="fig-shares"/);
    });
  });
});

describe("network discovery", () => {
  const ON = { LAN_IP: "192.168.1.10", SERVER_NAME: "nas" };

  async function dashboard(env: Record<string, string>): Promise<string> {
    let body = "";
    await withWeb(
      async ({ app }) => {
        const browser = new Browser(app);
        await browser.logIn();
        body = text((await browser.get("/")).body);
      },
      { env },
    );
    return body;
  }

  it("names the server, the address and all protocols", async () => {
    const body = await dashboard({ ...ON, DISCOVERY: "all" });
    assert.ok(
      body.includes(
        "Name on the network nas Address 192.168.1.10 Discovery WS-Discovery (Windows) and mDNS (macOS and Linux)",
      ),
      body,
    );
  });

  it("names only the protocol that is on", async () => {
    const wsd = await dashboard({ ...ON, DISCOVERY: "wsd" });
    assert.match(wsd, /Discovery WS-Discovery \(Windows\) /);
    assert.doesNotMatch(wsd, /mDNS/);
    const mdns = await dashboard({ ...ON, DISCOVERY: "mdns" });
    assert.match(mdns, /Discovery mDNS \(macOS and Linux\) /);
    assert.doesNotMatch(mdns, /WS-Discovery/);
  });

  it("says that discovery is off, also with a LAN address", async () => {
    const envs: Record<string, string>[] = [{}, { LAN_IP: "192.168.1.10" }];
    for (const env of envs) {
      const body = await dashboard(env);
      assert.match(body, /Discovery Off /);
      assert.doesNotMatch(body, /Name on the network|192\.168\.1\.10/);
    }
  });

  it("is shown when smbd is not running, and is refreshed with the status", async () => {
    await withWeb(
      async ({ app, service }) => {
        service.fail("status", 4, "smbd is not running");
        const browser = new Browser(app);
        await browser.logIn();
        for (const url of ["/", "/status"]) {
          assert.match(text((await browser.get(url, HX)).body), /Name on the network nas /);
        }
      },
      { env: { ...ON, DISCOVERY: "all" } },
    );
  });
});

const MINUTE = 60_000;

describe("status", () => {
  afterEach(() => mock.timers.reset());

  async function withTimezone(run: () => Promise<void>): Promise<void> {
    const before = process.env.TZ;
    process.env.TZ = "UTC";
    try {
      await run();
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  }

  it("shows who is connected and which files are open", async () => {
    await withTimezone(async () => {
      await withWeb(async ({ app, service }) => {
        service.output("status", SAMPLE_STATUS);
        const config = emptyConfig();
        config.users.push({ name: "alice", enabled: true, createdAt: NOW });
        config.shares.push({
          name: "data",
          path: "data",
          comment: "",
          browseable: true,
          readOnly: false,
          access: [],
        });
        await service.store.save(config);
        const browser = new Browser(app);
        await browser.logIn();
        const page = await browser.get("/");
        assert.equal(page.status, 200);
        const shown = text(page.body);
        assert.match(shown, / Server Running Samba 4\.23\.14 /);
        assert.match(shown, / alice 172\.19\.0\.3 SMB3_11 off data 2026-12-20 23:26:12 /);
        assert.match(shown, / a\.txt data alice /);
        assert.match(page.body, /<td class="muted" data-label="Encryption">off<\/td>/);
        assert.match(page.body, /hx-get="\/status"/);
        assert.match(page.body, /hx-trigger="every 10s"/);
        assert.match(page.body, /hx-swap="outerHTML"/);
        for (const [name, count] of [
          ["shares", "1"],
          ["users", "1"],
          ["connections", "1"],
          ["files", "1"],
        ]) {
          assert.match(shown, new RegExp(` ${name} ${count} `, "i"), name);
        }
        const section = /<section id="status"[\s\S]*<\/section>/.exec(page.body)?.[0] ?? "";
        assert.doesNotMatch(section, /<button|<form/);
        assert.match(page.body, /<span id="updated" class="hint">Updated 20\d\d-/);
      });
    });
  });

  it("says that nobody is connected", async () => {
    await withWeb(async ({ app, service }) => {
      service.output("status", EMPTY_STATUS);
      const browser = new Browser(app);
      await browser.logIn();
      const page = await browser.get("/");
      assert.match(page.body, /Nobody is connected\./);
      assert.match(page.body, /No files are open\./);
      assert.match(text(page.body), / Connections 0 Open files 0 /);
    });
  });

  it("answers /status with only the section and no cookie", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/");
      const page = await browser.get("/status", HX);
      assert.equal(page.status, 200);
      assert.match(page.body, /^<section id="status"/);
      // "Updated" in the heading is replaced too.
      assert.match(
        page.body,
        /<\/section>\s*<span id="updated" class="hint" hx-swap-oob="true">Updated /,
      );
      assert.doesNotMatch(page.body, /<html|name="_csrf"|id="messages"/);
      assert.equal(page.headers["set-cookie"], undefined);
    });
  });

  it("says that smbd is not running and keeps the rest of the page", async () => {
    await withWeb(async ({ app, service }) => {
      service.fail("status", 4, "smbd is not running");
      const browser = new Browser(app);
      await browser.logIn();
      const page = await browser.get("/");
      assert.equal(page.status, 200);
      assert.match(page.body, /Samba is not running\./);
      assert.match(page.body, /<span class="tag bad dot">Stopped<\/span>/);
      assert.equal(figure(page.body, "shares"), "0");
      assert.match(text(page.body), / Connections – Open files – /);
      assert.doesNotMatch(page.body, /Nobody is connected/);
      assert.match((await browser.get("/status", HX)).body, /Samba is not running\./);
    });
  });

  it("shows a status that cannot be read, with the original text", async () => {
    await withWeb(async ({ app, service, log }) => {
      service.fail("status", 1, "s6-ipcclient: fatal: Connection refused");
      const browser = new Browser(app);
      await browser.logIn();
      for (const url of ["/", "/status"]) {
        const page = await browser.get(url, HX);
        assert.equal(page.status, 200);
        assert.match(page.body, /Samba's status could not be read\./);
        assert.match(
          page.body,
          /The part of Sambadrome that runs as root \(smbctl\) did not answer\./,
        );
        assert.match(
          page.body,
          /<details id="status-detail-[0-9a-f]{12}" hx-preserve>[\s\S]*s6-ipcclient: fatal: Connection refused/,
        );
        assert.equal(figure(page.body, "shares"), "0");
        assert.equal(figure(page.body, "users"), "0");
        assert.match(page.body, /<span class="tag warn dot">Unknown<\/span>/);
      }
      assert.match(log(), /s6-ipcclient: fatal: Connection refused/);
    });
  });

  it("keeps an opened Details over a refresh only while the text is the same", async () => {
    await withWeb(async ({ app, service }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const idOf = async (): Promise<string | undefined> =>
        /<details id="([^"]+)" hx-preserve>/.exec((await browser.get("/status", HX)).body)?.[1];
      service.fail("status", 1, "s6-ipcclient: fatal: Connection refused");
      const first = await idOf();
      assert.ok(first);
      assert.equal(await idOf(), first);
      service.fail("status", 1, "s6-ipcclient: fatal: Permission denied");
      const second = await idOf();
      assert.ok(second);
      assert.notEqual(second, first);
      service.succeed("status");
      assert.equal(await idOf(), undefined);
    });
  });

  it("shows a status in a form that cannot be read", async () => {
    await withWeb(async ({ app, service }) => {
      service.output("status", "not json");
      const browser = new Browser(app);
      await browser.logIn();
      const page = await browser.get("/");
      assert.match(page.body, /Samba's status could not be read\./);
      assert.match(page.body, /The answer from smbstatus is in a form Sambadrome cannot read\./);
    });
  });

  it("does not keep the session alive", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-21T10:00:00Z") });
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/");
      for (let minutes = 5; minutes <= 55; minutes += 5) {
        mock.timers.tick(5 * MINUTE);
        assert.equal((await browser.get("/status", HX)).status, 200, `after ${minutes} minutes`);
      }
      mock.timers.tick(6 * MINUTE);
      const expired = await browser.get("/status", HX);
      assert.equal(expired.status, 401);
      assert.equal(expired.headers["hx-redirect"], "/login");
      assert.equal((await browser.get("/")).status, 303);
    });
  });

  it("keeps the session when the page itself is loaded", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-21T10:00:00Z") });
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/");
      mock.timers.tick(55 * MINUTE);
      await browser.get("/");
      mock.timers.tick(6 * MINUTE);
      assert.equal((await browser.get("/status", HX)).status, 200);
    });
  });

  it("needs the login", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      const plain = await browser.get("/status");
      assert.equal(plain.status, 303);
      assert.equal(plain.location, "/login");
      const htmx = await browser.get("/status", HX);
      assert.equal(htmx.status, 401);
      assert.equal(htmx.headers["hx-redirect"], "/login");
    });
  });

  it("does not log a successful /status", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/");
      await browser.get("/status", HX);
      assert.doesNotMatch(log(), /"path":"\/status"/);
      assert.match(log(), /"path":"\/"/);
    });
  });
});

describe("storages on the dashboard", () => {
  const share = (name: string, storage?: string): Share => ({
    name,
    path: name,
    comment: "",
    browseable: true,
    readOnly: false,
    access: [],
    ...(storage === undefined ? {} : { storage }),
  });

  /** What smbctl says about Samba: it runs, it does not, or its status cannot be read. */
  const SAMBA = [
    ["running", () => {}],
    ["stopped", (web: TestWeb) => web.service.fail("status", 4, "smbd is not running")],
    ["unreadable", (web: TestWeb) => web.service.fail("status", 1, "Connection refused")],
  ] as const;

  /**
   * Loads the page and its refresh with these shares, with Samba in each of its states, and gives
   * the HTML of each to "check".
   */
  async function everywhere(
    shares: Share[],
    prepare: (web: TestWeb) => void,
    check: (body: string, shown: string, what: string) => void,
  ): Promise<void> {
    for (const [samba, fail] of SAMBA) {
      await withWeb(async (web) => {
        await web.store.save({ ...emptyConfig(), shares });
        prepare(web);
        fail(web);
        const browser = new Browser(web.app);
        await browser.logIn();
        for (const url of ["/", "/status"]) {
          const { status, body } = await browser.get(url, HX);
          assert.equal(status, 200, `${samba} ${url}`);
          check(body, text(body), `${samba} ${url}`);
        }
      });
    }
  }

  /** Mounts another storage beside those of the test. */
  const mount = (web: TestWeb, name: string): void => {
    web.service.storages = [...web.service.storages, { name, dir: join(web.dir, name) }];
  };

  /** The rows of the panel "Storage", each as the texts of its cells. */
  const rows = (body: string): string[][] => {
    const panel = /<h2>Storage<\/h2>[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
    return [...panel.matchAll(/<tr><th scope="row">([\s\S]*?)<\/tr>/g)].map(([, row = ""]) =>
      row.split(/<\/t[hd]>/).map((cell) => cell.replace(/<[^>]*>/g, "")),
    );
  };

  /** The messages in red that are about a storage, without the markup. */
  const messages = (body: string): string[] =>
    [
      ...body.matchAll(
        /<div class="msg bad">(?:(?!<\/p>)[\s\S])*?<p>((?:(?!<\/p>)[\s\S])*)<\/p><\/div>/g,
      ),
    ]
      .map(([, message = ""]) => text(message))
      .filter((message) => !/Samba is not running|status could not be read/.test(message));

  it("shows the free space of the only storage under Server", async () => {
    const prepare = (web: TestWeb) => {
      web.service.freeBytes = async () => 512_000_000_000;
    };
    await everywhere([share("Data")], prepare, (body, shown, what) => {
      assert.match(shown, / Discovery Off Free space 512 GB /, what);
      assert.doesNotMatch(body, /<h2>Storage<\/h2>/, what);
      assert.deepEqual(messages(body), [], what);
    });
  });

  it("shows every storage in a panel when there are several", async () => {
    const prepare = (web: TestWeb) => {
      mount(web, "media");
      mount(web, "slow");
      web.service.freeBytes = async (folder) => {
        if (folder.endsWith("slow")) throw new Error("no answer");
        return folder.endsWith("media") ? 512_000_000_000 : 1_800_000_000_000;
      };
    };
    const shares = [share("Data"), share("Films", "media"), share("Music", "media")];
    await everywhere(shares, prepare, (body, shown, what) => {
      assert.deepEqual(
        rows(body),
        [
          ["shares", "/shares", "1.8 TB", "1", "Available", ""],
          ["media", "/storage/media", "512 GB", "2", "Available", ""],
          ["slow", "/storage/slow", "Not known", "0", "Available", ""],
        ],
        what,
      );
      assert.match(body, /<td data-label="Free space">512 GB<\/td><td data-label="Shares">2</);
      assert.doesNotMatch(shown, /Discovery Off Free space/, what);
      assert.deepEqual(messages(body), [], what);
    });
  });

  it("says that the free space of the only storage is not known", async () => {
    const prepare = (web: TestWeb) => {
      web.service.freeBytes = async () => {
        throw new Error("no answer");
      };
    };
    await everywhere([], prepare, (_body, shown, what) => {
      assert.match(shown, / Free space Not known /, what);
    });
  });

  it("says that a storage is gone", async () => {
    await everywhere(
      [share("Data"), share("Films", "media")],
      () => {},
      (body, _shown, what) => {
        assert.deepEqual(rows(body)[1], ["media", "/storage/media", "–", "1", "Not mounted", ""]);
        assert.match(body, /<span class="tag bad">Not mounted<\/span>/, what);
        assert.deepEqual(
          messages(body),
          [
            "The storage 'media' is gone: nothing is mounted at /storage/media. These shares cannot be used until it is back: Films. Mount its folder again in compose.yaml and run 'docker compose up -d'.",
          ],
          what,
        );
      },
    );
  });

  it("says that a disk is probably not mounted, also with only one storage", async () => {
    const prepare = (web: TestWeb) => {
      web.service.folderMissing = async () => true;
    };
    await everywhere([share("Data")], prepare, (body, shown, what) => {
      assert.deepEqual(
        rows(body),
        [["shares", "/shares", "–", "1", "Disk not mounted?", ""]],
        what,
      );
      assert.doesNotMatch(shown, /Discovery Off Free space/, what);
      const [message = "", ...more] = messages(body);
      assert.match(
        message,
        /^The disk of the storage 'shares' \(\/shares\) is probably not /,
        what,
      );
      assert.match(message, /Mount the disk and restart the container\./, what);
      assert.deepEqual(more, [], what);
    });
  });

  it("says that nothing is mounted", async () => {
    const prepare = (web: TestWeb) => {
      web.service.storages = [];
    };
    await everywhere([], prepare, (body, shown, what) => {
      const [message = "", ...more] = messages(body);
      assert.match(message, /^Nothing is mounted at \/shares or below \/storage, .*up -d'\.$/);
      assert.deepEqual(more, [], what);
      assert.doesNotMatch(body, /<h2>Storage<\/h2>/, what);
      assert.doesNotMatch(shown, /Free space/, what);
    });
    await everywhere([share("Data")], prepare, (body, _shown, what) => {
      assert.equal(messages(body).length, 2, what);
      assert.deepEqual(rows(body), [["shares", "/shares", "–", "1", "Not mounted", ""]], what);
    });
  });

  it("shows nothing about storages when config.json cannot be read", async () => {
    await withWeb(async ({ app, dir }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await writeFile(join(dir, "config.json"), "{");
      const { status, body } = await browser.get("/status", HX);
      assert.equal(status, 200);
      assert.match(body, /Samba's status could not be read\./);
      assert.doesNotMatch(body, /Free space|<h2>Storage<\/h2>|Nothing is mounted/);
    });
  });

  it("asks for the free space of a disk without waiting for the folders of another", async () => {
    await withWeb(async (web) => {
      await web.store.save({ ...emptyConfig(), shares: [share("Data")] });
      mount(web, "media");
      // The folders of the storage "shares" are not looked at until the test says so.
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      web.service.folderMissing = async () => {
        await held;
        return false;
      };
      let asked = () => {};
      const media = new Promise<boolean>((resolve) => {
        asked = () => resolve(true);
      });
      web.service.freeBytes = async (folder) => {
        if (folder.endsWith("media")) asked();
        return 512_000_000_000;
      };
      const browser = new Browser(web.app);
      await browser.logIn();
      const page = browser.get("/");
      let timer: NodeJS.Timeout | undefined;
      const limit = new Promise<boolean>((resolve) => {
        timer = setTimeout(resolve, 5000, false);
      });
      const askedFirst = await Promise.race([media, limit]);
      clearTimeout(timer);
      release();
      const { body } = await page;
      assert.ok(askedFirst, "the free space was not asked for while a folder was looked at");
      assert.deepEqual(rows(body), [
        ["shares", "/shares", "512 GB", "1", "Available", ""],
        ["media", "/storage/media", "512 GB", "0", "Available", ""],
      ]);
    });
  });

  // A disk stays unanswered for the rest of the process, so each test has a "dir" of its own.
  for (const [what, shares] of [
    ["a disk with a share", [share("Data")]],
    ["a disk without shares", []],
  ] as const) {
    it(`waits about a second, once, for ${what} that never answers`, async () => {
      await withWeb(async (web) => {
        await web.store.save({ ...emptyConfig(), shares: [...shares] });
        web.service.storages = [{ name: "shares", dir: join(web.dir, "slow") }];
        const never = <T>() => new Promise<T>(() => {});
        const asked: string[] = [];
        // As containerService does it.
        web.service.folderMissing = async (dir, folder) =>
          (await askDisk(dir, `folder ${folder}`, () => {
            asked.push("folder");
            return never<boolean>();
          })) === true;
        web.service.freeBytes = () => {
          asked.push("free");
          return never<number>();
        };
        const browser = new Browser(web.app);
        await browser.logIn();
        const timed = async () => {
          const started = performance.now();
          const { body } = await browser.get("/");
          assert.match(text(body), / Free space Not known /);
          assert.deepEqual(messages(body), []);
          return performance.now() - started;
        };
        const expected = shares.length > 0 ? ["folder"] : ["free"];
        const first = await timed();
        assert.ok(first > 900 && first < 1800, `${first} ms`);
        assert.deepEqual(asked, expected);
        const second = await timed();
        assert.ok(second < 500, `${second} ms`);
        assert.deepEqual(asked, expected);
      });
    });
  }
});
