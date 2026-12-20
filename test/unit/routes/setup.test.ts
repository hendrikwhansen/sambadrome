import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { Browser, PASSWORD, withWeb } from "../web.ts";

const MINUTE = 60_000;
const NEW_PASSWORD = "a brand new password";

afterEach(() => mock.timers.reset());

const options = { password: null };

function tokenIn(log: string): string {
  const all = [...log.matchAll(/setup token: ([0-9a-f]{32})/g)];
  return all.at(-1)?.[1] ?? "";
}

function form(token: string, password = NEW_PASSWORD, repeat = password) {
  return { token, password, repeat };
}

describe("setup mode", () => {
  it("redirects every page to /setup", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      for (const url of ["/", "/login", "/nothing"]) {
        const page = await browser.get(url);
        assert.equal(page.status, 303, url);
        assert.equal(page.location, "/setup", url);
      }
      const htmx = await browser.get("/", { "hx-request": "true" });
      assert.equal(htmx.status, 401);
      assert.equal(htmx.headers["hx-redirect"], "/setup");
      const page = await browser.get("/setup");
      assert.equal(page.status, 200);
      assert.match(page.body, /Setup token/);
    }, options);
  });

  it("refuses a wrong token and bad passwords without creating admin.json", async () => {
    await withWeb(async ({ app, admin, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      const token = tokenIn(log());
      assert.equal((await browser.post("/setup", { ...form(token), _csrf: "" })).status, 403);
      assert.equal((await browser.post("/setup", form("0".repeat(32)))).status, 401);
      assert.equal((await browser.post("/setup", form(token, "short"))).status, 422);
      assert.equal(
        (await browser.post("/setup", form(token, NEW_PASSWORD, "other one"))).status,
        422,
      );
      for (let i = 0; i < 15; i++) {
        assert.equal((await browser.post("/setup", form(token, "short"))).status, 422);
      }
      assert.equal(await admin.load(), undefined);
    }, options);
  });

  it("keeps the token in the form after a mistake in the password", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      const token = tokenIn(log());
      const page = await browser.post("/setup", form(token, "short"));
      assert.match(page.body, new RegExp(token));
    }, options);
  });

  it("blocks after 10 wrong tokens, also for the right one", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      for (let i = 0; i < 10; i++) {
        assert.equal((await browser.post("/setup", form("0".repeat(32)))).status, 401);
      }
      assert.equal((await browser.post("/setup", form(tokenIn(log())))).status, 429);
    }, options);
  });

  it("logs in with the right token, and closes /setup", async () => {
    await withWeb(async ({ app, admin, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      const page = await browser.post("/setup", form(tokenIn(log())));
      assert.equal(page.status, 303);
      assert.equal(page.location, "/");
      assert.ok(await admin.load());
      assert.equal((await browser.get("/")).status, 200);
      assert.equal((await browser.get("/setup")).status, 404);

      const other = new Browser(app, "192.168.1.51");
      const get = await other.get("/setup");
      assert.equal(get.status, 303);
      assert.equal(get.location, "/login");
      const post = await other.post("/setup", form(tokenIn(log())));
      assert.equal(post.status, 303);
      assert.equal(post.location, "/login");
      assert.equal((await other.logIn(NEW_PASSWORD)).status, 303);
    }, options);
  });

  it("does not log the password", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      await browser.post("/setup", form(tokenIn(log()), "never in the log 123"));
      assert.ok(!log().includes("never in the log"));
    }, options);
  });

  it("keeps the session of /setup for an hour of idle time", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 0, 1, 12, 0, 0) });
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      mock.timers.tick(59 * MINUTE);
      await browser.get("/setup");
      mock.timers.tick(2 * MINUTE);
      const page = await browser.post("/setup", form(tokenIn(log())));
      assert.equal(page.status, 303);
      assert.equal(page.location, "/");
    }, options);
  });

  it("lets only one of two setups at the same time succeed", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      const token = tokenIn(log());
      const pages = await Promise.all([
        browser.post("/setup", form(token)),
        browser.post("/setup", form(token)),
      ]);
      assert.deepEqual(pages.map((page) => page.status).sort(), [303, 409]);
      assert.ok(pages.find((page) => page.status === 409)?.body.includes("changed elsewhere"));
    }, options);
  });

  it("does not count setups with the right token as attempts, also not a refused one", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      for (let i = 0; i < 8; i++) {
        assert.equal((await browser.post("/setup", form("0".repeat(32)))).status, 401);
      }
      const token = tokenIn(log());
      const pages = await Promise.all([
        browser.post("/setup", form(token)),
        browser.post("/setup", form(token)),
      ]);
      assert.deepEqual(pages.map((page) => page.status).sort(), [303, 409]);

      // Two of the ten attempts are left.
      const other = new Browser(app);
      assert.equal((await other.logIn("wrong")).status, 401);
      assert.equal((await other.logIn("wrong")).status, 401);
      assert.equal((await other.logIn("wrong")).status, 429);
    }, options);
  });

  it("goes back to setup mode after remove, with a new token", async () => {
    await withWeb(async ({ app, admin, log }) => {
      const browser = new Browser(app);
      await browser.get("/setup");
      const old = tokenIn(log());
      await browser.post("/setup", form(old));
      await admin.remove();
      const page = await browser.get("/");
      assert.equal(page.status, 303);
      assert.equal(page.location, "/setup");
      await browser.get("/setup");
      assert.equal((await browser.post("/setup", form(old))).status, 401);
      const fresh = tokenIn(log());
      assert.notEqual(fresh, old);
      assert.equal((await browser.post("/setup", form(fresh, PASSWORD))).status, 303);
    }, options);
  });
});
