import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Browser, PASSWORD, withWeb } from "../web.ts";

const PROXY = { TRUSTED_PROXY: "172.20.0.0/16" };

describe("login rate limit", () => {
  it("blocks an address after 10 wrong passwords, also for the right one", async () => {
    await withWeb(async ({ app }) => {
      const loggedIn = new Browser(app);
      await loggedIn.logIn();

      const browsers = Array.from({ length: 12 }, () => new Browser(app));
      await Promise.all(browsers.map((browser) => browser.get("/login")));
      const pages = await Promise.all(
        browsers.map((browser) => browser.post("/login", { password: "wrong" })),
      );
      assert.equal(pages.filter((page) => page.status === 401).length, 10);
      assert.equal(pages.filter((page) => page.status === 429).length, 2);

      const blocked = new Browser(app);
      await blocked.get("/login");
      const page = await blocked.post("/login", { password: PASSWORD });
      assert.equal(page.status, 429);
      const retryAfter = Number(page.headers["retry-after"]);
      assert.ok(retryAfter > 840 && retryAfter <= 900, `retry-after was ${retryAfter}`);
      assert.match(page.body, /Try again in 15 minutes/);
      assert.doesNotMatch(page.body, /id="username-error"/);

      assert.equal((await loggedIn.get("/")).status, 200);
      const other = new Browser(app, "192.168.1.51");
      assert.equal((await other.logIn()).status, 303);
    });
  });

  it("does not count a request without a valid CSRF token", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      for (let i = 0; i < 15; i++) {
        const page = await browser.post("/login", { _csrf: "nonsense", password: "wrong" });
        assert.equal(page.status, 403);
      }
      assert.equal((await browser.post("/login", { password: PASSWORD })).status, 303);
    });
  });
});

describe("TRUSTED_PROXY", () => {
  const forwarded = { "x-forwarded-proto": "https", "x-forwarded-for": "192.168.1.60" };

  it("marks the cookie Secure behind HTTPS and logs the forwarded address", async () => {
    await withWeb(
      async ({ app, log }) => {
        const proxy = new Browser(app, "172.20.0.2");
        const before = await proxy.get("/login", forwarded);
        const cookie = String(before.headers["set-cookie"]);
        assert.match(cookie, /Secure/);
        assert.match(cookie, /SameSite=Strict/);
        await proxy.get("/login", forwarded);
        const csrf = proxy.csrf;
        const after = await proxy.post("/login", { password: PASSWORD, _csrf: csrf }, forwarded);
        assert.equal(after.status, 303);
        assert.match(String(after.headers["set-cookie"]), /Secure/);
        assert.match(String(after.headers["set-cookie"]), /SameSite=Strict/);
        assert.match(log(), /"address":"192\.168\.1\.60"/);
      },
      { env: PROXY },
    );
  });

  it("uses the address that the proxy added", async () => {
    await withWeb(
      async ({ app, log }) => {
        for (const address of ["172.20.0.2", "::ffff:172.20.0.2"]) {
          await new Browser(app, address).get("/login", {
            "x-forwarded-for": "1.1.1.1, 192.168.1.62",
          });
        }
        assert.equal(log().match(/"address":"192\.168\.1\.62"/g)?.length, 2);
      },
      { env: PROXY },
    );
  });

  it("ignores the headers from other addresses", async () => {
    await withWeb(
      async ({ app, log }) => {
        const page = await new Browser(app, "192.168.1.61").get("/login", forwarded);
        assert.doesNotMatch(String(page.headers["set-cookie"]), /Secure/);
        assert.match(log(), /"address":"192\.168\.1\.61"/);
        assert.doesNotMatch(log(), /192\.168\.1\.60/);
      },
      { env: PROXY },
    );
  });

  it("ignores the headers from every address when it is not set", async () => {
    await withWeb(async ({ app, log }) => {
      for (const address of ["172.20.0.2", "192.168.1.61"]) {
        const page = await new Browser(app, address).get("/login", forwarded);
        assert.doesNotMatch(String(page.headers["set-cookie"]), /Secure/);
        assert.match(String(page.headers["set-cookie"]), /HttpOnly/);
      }
      assert.doesNotMatch(log(), /192\.168\.1\.60/);
    });
  });
});
