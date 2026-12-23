import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ServiceError } from "../../src/errors.ts";
import type { Notice } from "../../src/samba/notices.ts";
import { SmbctlError } from "../../src/samba/smbctl.ts";
import { Browser, type TestWeb, withWeb } from "./web.ts";

const VIEWS = join(import.meta.dirname, "..", "..", "src", "views");

/** Runs a test with a logged-in browser and the routes /boom, /form, /field and /change. */
async function start(run: (browser: Browser, web: TestWeb) => Promise<void>): Promise<void> {
  await withWeb(async (web) => {
    web.app.get("/boom", () => {
      throw new Error("secret detail");
    });
    web.app.get("/translated", () => {
      throw new ServiceError("failed", "the share could not be created", {
        cause: new SmbctlError(
          "Samba's configuration check (testparm) refused the new smb.conf",
          1,
          "testparm rejected smb.conf: bad line",
        ),
      });
    });
    web.app.post("/form", (_request, reply) => reply.send("ok"));
    web.app.get("/field", (request, reply) =>
      reply.page("field", JSON.parse(String((request.query as { data: string }).data))),
    );
    // Ends like a change that was made, with the notices in the query.
    web.app.get("/change", (request, reply) => {
      request.session.set("notice", "It <b>was</b> done.");
      request.session.set(
        "notices",
        JSON.parse(String((request.query as { data: string }).data)) as Notice[],
      );
      return reply.redirect("/", 303);
    });
    const browser = new Browser(web.app);
    await browser.logIn();
    await browser.get("/");
    await run(browser, web);
  });
}

function title(body: string): string {
  return /<title>(.*?)<\/title>/.exec(body)?.[1] ?? "";
}

describe("pages", () => {
  it("shows / as an HTML page", async () => {
    await start(async (browser) => {
      const response = await browser.get("/");
      assert.equal(response.status, 200);
      assert.match(String(response.headers["content-type"]), /^text\/html/);
      assert.equal(title(response.body), "Dashboard - Sambadrome");
      assert.equal(response.headers["cache-control"], "no-store");
    });
  });

  it("shows an unknown page as an HTML page with 404", async () => {
    await start(async (browser) => {
      const response = await browser.get("/nothing");
      assert.equal(response.status, 404);
      assert.match(String(response.headers["content-type"]), /^text\/html/);
      assert.equal(title(response.body), "Page not found - Sambadrome");
    });
  });

  it("shows a failing route as an HTML page with 500, without the error text", async () => {
    await start(async (browser, web) => {
      const response = await browser.get("/boom");
      assert.equal(response.status, 500);
      assert.equal(title(response.body), "Something went wrong - Sambadrome");
      assert.ok(!response.body.includes("secret detail"));
      assert.ok(web.log().includes("secret detail"));
    });
  });

  it("refuses a form over 16 kB with 413", async () => {
    await start(async (browser) => {
      const response = await browser.post("/form", { a: "x".repeat(17 * 1024) });
      assert.equal(response.status, 413);
      assert.equal(title(response.body), "The request was refused - Sambadrome");
      assert.match(response.body, /The form is too large\./);
    });
  });

  it("refuses JSON with 415", async () => {
    await start(async (browser) => {
      const response = await browser.post("/form", {}, { "content-type": "application/json" });
      assert.equal(response.status, 415);
      assert.match(response.body, /The request could not be understood\./);
    });
  });

  it("shows the log out button only when logged in", async () => {
    await start(async (browser, web) => {
      assert.match((await browser.get("/")).body, /action="\/logout"/);
      const guest = await new Browser(web.app).get("/login");
      assert.equal(title(guest.body), "Log in - Sambadrome");
      assert.ok(!guest.body.includes("/logout"));
    });
  });
});

describe("the pages without a menu", () => {
  /** The card in the middle of the layout, with the app's stylesheet. */
  function card(body: string): void {
    assert.match(body, /<link rel="stylesheet" href="\/public\/app\.css">/);
    assert.match(body, /<body class="app center">\s*<main class="card">/);
  }

  it("shows the login page as a card", async () => {
    await withWeb(async ({ app }) => {
      const page = await new Browser(app).get("/login");
      assert.equal(page.status, 200);
      card(page.body);
    });
  });

  it("shows the setup page as a card, with where to find the token", async () => {
    await withWeb(
      async ({ app }) => {
        const page = await new Browser(app).get("/setup");
        assert.equal(page.status, 200);
        card(page.body);
        assert.match(page.body, /<code>docker logs sambadrome<\/code>/);
      },
      { password: null },
    );
  });

  it("shows the closed page as a card", async () => {
    await withWeb(async ({ app, dir }) => {
      await writeFile(join(dir, "admin.json"), "{");
      const page = await new Browser(app).get("/login");
      assert.equal(page.status, 503);
      assert.equal(title(page.body), "The admin password cannot be read - Sambadrome");
      card(page.body);
    });
  });
});

describe("messages", () => {
  const change = (browser: Browser, ...notices: Notice[]) =>
    browser.get(`/change?data=${encodeURIComponent(JSON.stringify(notices))}`);

  it("shows what was done with its warnings and notes, once", async () => {
    await start(async (browser) => {
      await change(
        browser,
        { level: "warning", code: "short-password" },
        { level: "note", code: "access-after-reconnect", share: "Data" },
      );
      const { body } = await browser.get("/");
      assert.match(body, /It &lt;b&gt;was&lt;\/b&gt; done\./);
      assert.match(body, /Warning: the password has fewer than 8 characters\.</);
      assert.match(body, /Note: clients that are already connected to &#39;Data&#39; can write/);
      const next = await browser.get("/");
      assert.doesNotMatch(next.body, /done\.|Warning|Note:/);
      assert.match(next.body, /<div id="messages"/);
    });
  });

  it("shows the command that fixes a folder, also with the longest name", async () => {
    const path = `${"a".repeat(204)}/`.repeat(5).slice(0, -1);
    assert.equal(path.length, 1024);
    const folder = { created: false, uid: 0, gid: 0, mode: "755", usable: false };
    const owner = { uid: 1000, gid: 1000 };
    const notice: Notice = { level: "warning", code: "folder-not-owned", path, folder, owner };
    const share = "s".repeat(32);
    const limitGB = 1_000_000;
    await start(async (browser) => {
      await change(
        browser,
        notice,
        { level: "warning", code: "limit-over-space", share, limitGB, roomGB: limitGB - 1 },
        { level: "warning", code: "other-files", share },
        { level: "warning", code: "apply-warning", text: "w".repeat(300) },
      );
      // Browsers drop a larger cookie, and the administrator would be logged out.
      const { length } = browser.cookie;
      assert.ok(length < 3900, `the cookie has ${length} characters`);
      const { body } = await browser.get("/");
      assert.match(body, /mounted at \/shares:</);
      const command = `sudo chown -R 1000:1000 &#39;./${path}&#39;`;
      assert.ok(body.includes(`<pre><code>${command}</code></pre>`));
    });
  });
});

describe("static files", () => {
  it("serves every file that the pages link to", async () => {
    await start(async (browser, web) => {
      const urls = ["/", "/shares", "/shares/_new", "/users", "/users/_new", "/audit", "/account"];
      const pages = [(await new Browser(web.app).get("/login")).body];
      for (const url of urls) pages.push((await browser.get(url)).body);
      const linked = pages.flatMap((body) =>
        [...body.matchAll(/(?:href|src)="(\/public\/[^"]+)"/g)].map((match) => match[1] ?? ""),
      );
      const paths = [...new Set(linked)].sort();
      assert.deepEqual(paths, [
        "/public/app.css",
        "/public/htmx-2.0.11.min.js",
        "/public/logo.svg",
      ]);
      const types = { css: /^text\/css/, js: /^text\/javascript/, svg: /^image\/svg\+xml/ };
      for (const path of paths) {
        const response = await web.app.inject({ url: path });
        assert.equal(response.statusCode, 200, path);
        const type = types[path.split(".").at(-1) as keyof typeof types];
        assert.match(String(response.headers["content-type"]), type, path);
        const cache = String(response.headers["cache-control"]);
        // Files with their version in the name never change.
        if (/\d\.min\./.test(path)) assert.match(cache, /immutable/, path);
        else assert.equal(cache, "no-cache", path);
      }
    });
  });

  it("loads nothing from other servers", async () => {
    await start(async (browser) => {
      const page = await browser.get("/");
      assert.ok(!/(?:href|src)="(?:https?:)?\/\//.test(page.body));
    });
  });

  it("serves nothing else", async () => {
    await start(async (browser) => {
      for (const url of [
        "/public/",
        "/public/../package.json",
        "/public/app.css.map",
        // Pico CSS was removed, and must not come back.
        "/public/pico-2.1.1.min.css",
      ]) {
        const response = await browser.get(url);
        assert.equal(response.status, 404, url);
      }
    });
  });

  it("does not log a request for a static file", async () => {
    await start(async (_browser, web) => {
      const count = () => web.log().split("/public/app.css").length - 1;
      const before = count();
      await web.app.inject({ url: "/public/app.css" });
      assert.equal(count(), before);
    });
  });
});

describe("the form field", () => {
  async function field(data: object): Promise<string> {
    let body = "";
    await start(async (browser) => {
      body = (await browser.get(`/field?data=${encodeURIComponent(JSON.stringify(data))}`)).body;
    });
    return body;
  }

  it("escapes label, value and error", async () => {
    const body = await field({
      name: "user",
      type: "text",
      label: "<b>Name</b>",
      value: 'a"b<b>',
      error: '<b>bad</b> "x"',
    });
    assert.ok(!body.includes("<b>"));
    assert.match(body, /&lt;b&gt;Name&lt;\/b&gt;/);
    assert.match(body, /value="a&quot;b&lt;b&gt;"/);
    assert.match(body, /&lt;b&gt;bad&lt;\/b&gt; &quot;x&quot;/);
  });

  it("shows a suffix after the input, and describes the input with it", async () => {
    const body = await field({
      name: "size",
      type: "text",
      label: "Size",
      suffix: "GB",
      inputmode: "numeric",
      hint: "A hint",
    });
    assert.match(
      body,
      /<div class="prefix suffix">\s*<input id="size"[^>]*>\s*<span id="size-suffix">GB<\/span>\s*<\/div>/,
    );
    assert.match(body, /aria-describedby="size-suffix size-hint"/);
    assert.match(body, /inputmode="numeric"/);
  });

  it("shows a command after the hint", async () => {
    const body = await field({
      name: "token",
      type: "text",
      label: "Token",
      hint: "It is in the log:",
      command: "docker logs sambadrome",
    });
    assert.match(
      body,
      /<small class="hint" id="token-hint">It is in the log: <code>docker logs sambadrome<\/code><\/small>/,
    );
  });

  it("connects an error to its field", async () => {
    const body = await field({ name: "user", type: "text", label: "User", error: "Wrong." });
    assert.match(body, /aria-invalid="true"/);
    assert.match(body, /aria-describedby="user-error"/);
    assert.match(body, /<small class="err" id="user-error">Wrong\.<\/small>/);
  });

  it("has neither without an error", async () => {
    const body = await field({ name: "user", type: "text", label: "User" });
    assert.ok(!body.includes("aria-invalid"));
    assert.ok(!body.includes("aria-describedby"));
  });
});

describe("the templates", () => {
  for (const file of readdirSync(VIEWS)) {
    it(`${file} has no inline script, inline style or event attribute`, () => {
      const text = readFileSync(join(VIEWS, file), "utf8");
      assert.ok(!/style\s*=/i.test(text), "style attribute");
      assert.ok(!/<style/i.test(text), "style element");
      assert.ok(!/javascript:/i.test(text), "javascript: URL");
      assert.ok(!/\son[a-z]+\s*=/i.test(text), "event attribute");
      assert.ok(!/<script(?![^>]*\ssrc=)/i.test(text), "inline script");
    });
  }
});

describe("the original text of a translated error", () => {
  it("is shown once, under Details, on the failed page", async () => {
    await start(async (browser, web) => {
      const { status, body } = await browser.get("/translated");
      assert.equal(status, 500);
      assert.equal(title(body), "Something went wrong - Sambadrome");
      assert.equal(body.match(/<details>/g)?.length, 1);
      assert.match(body, /<details>.*<code>testparm rejected smb\.conf: bad line<\/code>/s);
      assert.match(web.log(), /testparm rejected smb\.conf: bad line/);
    });
  });
});
