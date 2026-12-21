import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, it, mock } from "node:test";
import { buildApp } from "../../../src/app.ts";
import { loadSessionKey } from "../../../src/auth/session-key.ts";
import { SetupMode } from "../../../src/auth/setup-mode.ts";
import { readSettings } from "../../../src/settings.ts";
import { Browser, PASSWORD, withWeb } from "../web.ts";

const MINUTE = 60_000;
const START = Date.UTC(2030, 0, 1, 12, 0, 0);

function freezeTime(): void {
  mock.timers.enable({ apis: ["Date"], now: START });
}

afterEach(() => mock.timers.reset());

describe("logged out", () => {
  it("redirects every page to /login", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      for (const url of ["/", "/nothing"]) {
        const page = await browser.get(url);
        assert.equal(page.status, 303, url);
        assert.equal(page.location, "/login", url);
      }
      const logout = await browser.post("/logout");
      assert.equal(logout.status, 303);
      assert.equal(logout.location, "/login");
    });
  });

  it("answers htmx with 401 and hx-redirect", async () => {
    await withWeb(async ({ app }) => {
      const page = await new Browser(app).get("/", { "hx-request": "true" });
      assert.equal(page.status, 401);
      assert.equal(page.headers["hx-redirect"], "/login");
    });
  });

  it("serves static files without a cookie", async () => {
    await withWeb(async ({ app }) => {
      const response = await app.inject({ url: "/public/app.css" });
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["set-cookie"], undefined);
    });
  });
});

describe("login", () => {
  it("refuses a wrong or empty password with 401", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      for (const password of ["wrong password", ""]) {
        await browser.get("/login");
        const page = await browser.post("/login", { password });
        assert.equal(page.status, 401);
        assert.match(page.body, /The password is wrong\./);
      }
    });
  });

  it("logs in with the right password", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      const page = await browser.post("/login", { password: PASSWORD });
      assert.equal(page.status, 303);
      assert.equal(page.location, "/");
      const cookie = String(page.headers["set-cookie"]);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Strict/i);
      assert.doesNotMatch(cookie, /Secure/i);
      assert.equal((await browser.get("/")).status, 200);
      const again = await browser.get("/login");
      assert.equal(again.status, 303);
      assert.equal(again.location, "/");
      assert.equal((await browser.get("/nothing")).status, 404);
    });
  });
});

describe("CSRF", () => {
  it("refuses POST /login without a token or with a wrong one", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      for (const _csrf of ["", "wrong"]) {
        const page = await browser.post("/login", { _csrf, password: PASSWORD });
        assert.equal(page.status, 403);
      }
      assert.equal((await browser.get("/")).status, 303);
    });
  });

  it("refuses POST /logout without a token, with a wrong one and with one from before the login", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      const before = browser.csrf;
      await browser.post("/login", { password: PASSWORD });
      await browser.get("/");
      for (const _csrf of ["", "wrong", before]) {
        const page = await browser.post("/logout", { _csrf });
        assert.equal(page.status, 403);
      }
      assert.equal((await browser.get("/")).status, 200);
      assert.equal((await browser.post("/logout")).status, 303);
    });
  });
});

describe("logout", () => {
  it("ends the session", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/");
      const page = await browser.post("/logout");
      assert.equal(page.location, "/login");
      const home = await browser.get("/");
      assert.equal(home.status, 303);
      assert.equal(home.location, "/login");
    });
  });
});

describe("expiry", () => {
  it("ends after the idle time and renews on use", async () => {
    freezeTime();
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      // The first page sets a new cookie anyway, as it puts the CSRF secret in the session.
      await browser.get("/");
      mock.timers.tick(59 * MINUTE);
      const old = new Browser(app);
      old.cookie = browser.cookie;
      assert.equal((await browser.get("/")).status, 200);
      mock.timers.tick(2 * MINUTE);
      assert.equal((await old.get("/")).status, 303, "not renewed");
      assert.equal((await browser.get("/")).status, 200, "renewed");
      mock.timers.tick(61 * MINUTE);
      assert.equal((await browser.get("/")).status, 303, "idle");
    });
  });

  it("ends after 12 hours when it is used all the time", async () => {
    freezeTime();
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      for (let minutes = 50; minutes < 12 * 60; minutes += 50) {
        mock.timers.tick(50 * MINUTE);
        assert.equal((await browser.get("/")).status, 200, `after ${minutes} minutes`);
      }
      mock.timers.tick(50 * MINUTE);
      assert.equal((await browser.get("/")).status, 303);
    });
  });

  it("uses SESSION_IDLE_MINUTES and SESSION_MAX_MINUTES", async () => {
    freezeTime();
    await withWeb(
      async ({ app }) => {
        const browser = new Browser(app);
        await browser.logIn();
        mock.timers.tick(4 * MINUTE);
        assert.equal((await browser.get("/")).status, 200);
        mock.timers.tick(4 * MINUTE);
        assert.equal((await browser.get("/")).status, 200);
        mock.timers.tick(3 * MINUTE);
        assert.equal((await browser.get("/")).status, 303, "max time");
        await browser.logIn();
        mock.timers.tick(6 * MINUTE);
        assert.equal((await browser.get("/")).status, 303, "idle time");
      },
      { env: { SESSION_IDLE_MINUTES: "5", SESSION_MAX_MINUTES: "10" } },
    );
  });

  it("keeps a login form working for the idle time after it was last loaded", async () => {
    freezeTime();
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      mock.timers.tick(59 * MINUTE);
      await browser.get("/login");
      mock.timers.tick(2 * MINUTE);
      const page = await browser.post("/login", { password: PASSWORD });
      assert.equal(page.status, 303);
      assert.equal(page.location, "/");
    });
  });

  it("refuses a login form that was opened 61 minutes ago, also with the right password", async () => {
    freezeTime();
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      mock.timers.tick(61 * MINUTE);
      const page = await browser.post("/login", { password: PASSWORD });
      assert.equal(page.status, 403);
      assert.match(page.body, /The form has expired/);
    });
  });
});

describe("restart and password change", () => {
  it("accepts the cookie in another app with the same key, and not with another key", async () => {
    await withWeb(async ({ app, admin, audit, dir, service }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const build = async (key: Buffer) =>
        buildApp({
          settings: readSettings({}),
          service,
          setup: new SetupMode({ admin, log: () => {} }),
          admin,
          audit,
          sessionKey: key,
        });
      const same = await build(await loadSessionKey(dir));
      const other = await build(Buffer.alloc(32, 1));
      try {
        const restarted = new Browser(same);
        restarted.cookie = browser.cookie;
        assert.equal((await restarted.get("/")).status, 200);
        const foreign = new Browser(other);
        foreign.cookie = browser.cookie;
        assert.equal((await foreign.get("/")).status, 303);
      } finally {
        await same.close();
        await other.close();
      }
    });
  });

  it("ends sessions after changePassword", async () => {
    await withWeb(async ({ app, admin }) => {
      const browser = new Browser(app);
      await browser.logIn();
      assert.equal((await browser.get("/")).status, 200);
      const current = await admin.load();
      assert.ok(current);
      await admin.changePassword(current, "another password 123");
      assert.equal((await browser.get("/")).status, 303);
    });
  });

  it("ends sessions after remove", async () => {
    await withWeb(async ({ app, admin }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await admin.remove();
      const page = await browser.get("/");
      assert.equal(page.status, 303);
      assert.equal(page.location, "/setup");
    });
  });
});

describe("admin.json that cannot be used", () => {
  it("answers 503 everywhere and accepts no password", async () => {
    await withWeb(async ({ app, dir }) => {
      await writeFile(join(dir, "admin.json"), "{");
      const browser = new Browser(app);
      for (const url of ["/", "/login", "/nothing"]) {
        const page = await browser.get(url);
        assert.equal(page.status, 503, url);
        assert.match(page.body, /cannot be read/);
      }
      assert.equal((await app.inject({ url: "/public/app.css" })).statusCode, 200);
      const login = await browser.post("/login", { password: PASSWORD });
      assert.equal(login.status, 503);
    });
  });

  it("redirects to /setup without an admin.json", async () => {
    await withWeb(
      async ({ app }) => {
        const page = await new Browser(app).get("/");
        assert.equal(page.status, 303);
        assert.equal(page.location, "/setup");
      },
      { password: null },
    );
  });
});

describe("log", () => {
  it("contains neither the password nor a cookie", async () => {
    await withWeb(async ({ app, log }) => {
      const browser = new Browser(app);
      await browser.get("/login");
      await browser.post("/login", { password: "wrong password xyz" });
      await browser.get("/login");
      await browser.post("/login", { password: PASSWORD });
      await browser.get("/");
      const text = log();
      assert.ok(text.includes('"msg":"login"'));
      assert.ok(!text.includes(PASSWORD));
      assert.ok(!text.includes("wrong password xyz"));
      assert.ok(!text.includes(decodeURIComponent(browser.cookie.split("=")[1] ?? "?")));
      assert.ok(!text.includes("posh-samba-session"));
    });
  });
});
