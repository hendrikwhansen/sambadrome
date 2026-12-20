import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AdminStore } from "../../../src/auth/admin-store.ts";
import { run } from "../../../src/cli/run.ts";
import { emptyConfig } from "../../../src/config/schema.ts";
import { context } from "../samba/context.ts";
import { Browser, withWeb } from "../web.ts";

const NOW = "2026-01-01T00:00:00.000Z";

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
      const home = await browser.get("/");
      assert.doesNotMatch(home.body, /aria-current/);
      assert.match(home.body, /Log out/);
    });
  });

  it("shows commands that work in the CLI", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const cli = await context();
      try {
        cli.output("share-mkdir", "created 1000:1000 775 ok\n");
        const errors: string[] = [];
        // The users first, as the shares page gives alice access.
        for (const [url, count] of [
          ["/users", 3],
          ["/shares", 4],
        ] as const) {
          const { body } = await browser.get(url);
          const commands = [
            ...body.matchAll(/docker exec (?:-it )?posh-samba posh-samba ([^<\n]+)/g),
          ];
          assert.equal(commands.length, count, url);
          for (const [, line = ""] of commands) {
            const argv = (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replaceAll('"', ""));
            const code = await run(argv, {
              admin: new AdminStore(cli.dir, cli.lock),
              service: cli,
              readPassword: async () => "secret123",
              stdout: () => {},
              stderr: (text) => errors.push(text),
            });
            assert.equal(code, 0, `${line}: ${errors.join(" ")}`);
          }
        }
      } finally {
        await cli.cleanup();
      }
    });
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
      assert.equal((await browser.get("/shares")).status, 200);
    });
  });
});
