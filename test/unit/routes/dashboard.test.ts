import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { emptyConfig } from "../../../src/config/schema.ts";
import { EMPTY_STATUS, SAMPLE_STATUS } from "../samba/status-sample.ts";
import { Browser, withWeb } from "../web.ts";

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
