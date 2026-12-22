import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { emptyConfig } from "../../../src/config/schema.ts";
import { EMPTY_STATUS, SAMPLE_STATUS } from "../samba/status-sample.ts";
import { Browser, withWeb } from "../web.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const HX = { "hx-request": "true" };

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
      assert.doesNotMatch(home.body, /aria-current/);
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
      assert.match(empty.body, /0 shares/);
      assert.match(empty.body, /0 users/);
      assert.match(empty.body, /href="\/shares"/);
      assert.match(empty.body, /href="\/users"/);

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
      assert.match(page.body, /1 share</);
      assert.match(page.body, /2 users/);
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
      assert.doesNotMatch(page.body, /\d+ shares/);
    });
  });
});

describe("network discovery", () => {
  const ON = { LAN_IP: "192.168.1.10", SERVER_NAME: "nas" };
  const text = (body: string) => body.replace(/<[^>]*>/g, "");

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
        "Network discovery is on: this server announces itself as nas on 192.168.1.10, with WS-Discovery (Windows) and mDNS (macOS and Linux).",
      ),
    );
  });

  it("names only the protocol that is on", async () => {
    const wsd = await dashboard({ ...ON, DISCOVERY: "wsd" });
    assert.match(wsd, /with WS-Discovery/);
    assert.doesNotMatch(wsd, /mDNS/);
    const mdns = await dashboard({ ...ON, DISCOVERY: "mdns" });
    assert.match(mdns, /with mDNS/);
    assert.doesNotMatch(mdns, /WS-Discovery/);
  });

  it("says that discovery is off, also with a LAN address", async () => {
    assert.match(await dashboard({}), /Network discovery is off\./);
    assert.match(await dashboard({ LAN_IP: "192.168.1.10" }), /Network discovery is off\./);
  });

  it("is shown when smbd is not running and is not part of /status", async () => {
    await withWeb(
      async ({ app, service }) => {
        service.fail("status", 4, "smbd is not running");
        const browser = new Browser(app);
        await browser.logIn();
        assert.match((await browser.get("/")).body, /Network discovery is on/);
        assert.doesNotMatch((await browser.get("/status", HX)).body, /Network discovery/);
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
        assert.match(page.body, /smbd is running \(Samba 4\.23\.14\)\./);
        assert.match(
          page.body,
          /<td>alice<\/td><td>172\.19\.0\.3<\/td><td>SMB3_11<\/td><td>off<\/td><td>data<\/td><td>2026-12-20 23:26:12<\/td>/,
        );
        assert.match(page.body, /<td>data<\/td><td>a\.txt<\/td><td>alice<\/td>/);
        assert.match(page.body, /hx-get="\/status"/);
        assert.match(page.body, /hx-trigger="every 10s"/);
        assert.match(page.body, /hx-swap="outerHTML"/);
        assert.match(page.body, /1 share</);
        assert.match(page.body, /1 user</);
        assert.doesNotMatch(
          page.body.slice(page.body.indexOf('id="status"'), page.body.indexOf("</section>")),
          /<button|<form/,
        );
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
      assert.match(page.body, /smbd is not running\./);
      assert.match(page.body, /0 shares/);
      assert.match((await browser.get("/status", HX)).body, /smbd is not running\./);
    });
  });

  it("shows a status that cannot be read, with the original text", async () => {
    await withWeb(async ({ app, service, log }) => {
      service.fail("status", 1, "sudo: a password is required");
      const browser = new Browser(app);
      await browser.logIn();
      for (const url of ["/", "/status"]) {
        const page = await browser.get(url, HX);
        assert.equal(page.status, 200);
        assert.match(page.body, /Samba's status could not be read\./);
        assert.match(page.body, /Sudo refused to run smbctl as root\./);
        assert.match(
          page.body,
          /<details id="status-detail-[0-9a-f]{12}" hx-preserve>[\s\S]*sudo: a password is required/,
        );
        if (url === "/") {
          assert.match(page.body, /0 shares/);
          assert.match(page.body, /0 users/);
        }
      }
      assert.match(log(), /sudo: a password is required/);
    });
  });

  it("keeps an opened Details over a refresh only while the text is the same", async () => {
    await withWeb(async ({ app, service }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const idOf = async (): Promise<string | undefined> =>
        /<details id="([^"]+)" hx-preserve>/.exec((await browser.get("/status", HX)).body)?.[1];
      service.fail("status", 1, "sudo: a password is required");
      const first = await idOf();
      assert.ok(first);
      assert.equal(await idOf(), first);
      service.fail("status", 1, "sudo: a different text");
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
