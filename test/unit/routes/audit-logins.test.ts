import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { describe, it } from "node:test";
import { Browser, PASSWORD, type TestWeb, withWeb } from "../web.ts";

const NEW_PASSWORD = "a brand new password";
const WARNING = /Warning: the audit log could not be written:/;

async function entries(web: TestWeb) {
  return (await web.audit.read()).map((entry) => ({ ...entry, time: undefined }));
}

function tokenIn(log: string): string {
  return [...log.matchAll(/setup token: ([0-9a-f]{32})/g)].at(-1)?.[1] ?? "";
}

const admin = { actor: "admin", source: "web", address: "192.168.1.50", target: "admin" };

describe("audit entries for logins", () => {
  it("a login and a wrong password write one entry each", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      assert.equal((await browser.logIn("wrong password here")).status, 401);
      assert.deepEqual(await entries(web), [
        {
          ...admin,
          time: undefined,
          action: "login",
          result: "failed",
          error: "wrong password",
        },
      ]);
      assert.equal((await browser.post("/login", { password: PASSWORD })).status, 303);
      const all = await entries(web);
      assert.equal(all.length, 2);
      assert.deepEqual(all[0], { ...admin, time: undefined, action: "login", result: "ok" });
    });
  });

  it("attempts refused by the rate limit write nothing", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.get("/login");
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        statuses.push((await browser.post("/login", { password: "wrong password" })).status);
      }
      assert.deepEqual(statuses.slice(10), [429, 429]);
      const all = await entries(web);
      assert.equal(all.length, 10);
      assert.ok(all.every((entry) => entry.action === "login" && entry.result === "failed"));
    });
  });

  it("a CSRF failure writes nothing", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.get("/login");
      const page = await browser.post("/login", { password: PASSWORD, _csrf: "" });
      assert.equal(page.status, 403);
      assert.deepEqual(await entries(web), []);
    });
  });

  it("a logout writes one entry and a log line", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      await browser.get("/");
      assert.equal((await browser.post("/logout")).status, 303);
      const all = await entries(web);
      assert.equal(all.length, 2);
      assert.deepEqual(all[0], { ...admin, time: undefined, action: "logout", result: "ok" });
      assert.match(web.log(), /"msg":"logout"/);
    });
  });
});

describe("audit entries for setup", () => {
  const options = { password: null };

  it("writes an entry for a wrong token and a completed setup, none for a 422", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.get("/setup");
      const token = tokenIn(web.log());
      const form = (t: string, password = NEW_PASSWORD, repeat = password) => ({
        token: t,
        password,
        repeat,
      });
      assert.equal((await browser.post("/setup", form("0".repeat(32)))).status, 401);
      assert.deepEqual(await entries(web), [
        {
          ...admin,
          time: undefined,
          action: "setup",
          result: "failed",
          error: "wrong setup token",
        },
      ]);
      assert.equal(
        (await browser.post("/setup", form(token, NEW_PASSWORD, "other one"))).status,
        422,
      );
      assert.equal((await entries(web)).length, 1);
      assert.equal((await browser.post("/setup", form(token))).status, 303);
      const all = await entries(web);
      assert.equal(all.length, 2);
      assert.deepEqual(all[0], { ...admin, time: undefined, action: "setup", result: "ok" });
    }, options);
  });
});

describe("audit entries for the admin password", () => {
  const form = (fields = {}) => ({
    current: PASSWORD,
    password: NEW_PASSWORD,
    repeat: NEW_PASSWORD,
    ...fields,
  });

  it("writes an entry for a refused and a made change, none for a 422", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      await browser.get("/account");
      const before = (await entries(web)).length;
      assert.equal((await browser.post("/account", form({ current: "not it" }))).status, 401);
      assert.equal((await browser.post("/account", form({ password: "short" }))).status, 422);
      let all = await entries(web);
      assert.equal(all.length, before + 1);
      assert.deepEqual(all[0], {
        ...admin,
        time: undefined,
        action: "admin.passwd",
        result: "failed",
        error: "wrong current password",
      });
      assert.equal((await browser.post("/account", form())).status, 303);
      all = await entries(web);
      assert.equal(all.length, before + 2);
      assert.deepEqual(all[0], { ...admin, time: undefined, action: "admin.passwd", result: "ok" });
    });
  });
});

describe("an audit log that cannot be written", () => {
  it("does not stop a login, and warns the administrator only", async () => {
    await withWeb(async (web) => {
      await mkdir(web.audit.file);
      const visitor = new Browser(web.app);
      const wrong = await visitor.logIn("wrong password here");
      assert.equal(wrong.status, 401);
      assert.doesNotMatch(wrong.body, WARNING);
      assert.match(web.log(), /audit log could not be written/);
      const login = await visitor.post("/login", { password: PASSWORD });
      assert.equal(login.status, 303);
      assert.equal(login.location, "/");
      assert.match((await visitor.get("/")).body, WARNING);
    });
  });

  it("warns after a refused and a made password change", async () => {
    await withWeb(async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      await browser.get("/account");
      await rm(web.audit.file, { force: true });
      await mkdir(web.audit.file);
      const refused = await browser.post("/account", {
        current: "not it",
        password: NEW_PASSWORD,
        repeat: NEW_PASSWORD,
      });
      assert.equal(refused.status, 401);
      assert.match(refused.body, WARNING);
      const changed = await browser.post("/account", {
        current: PASSWORD,
        password: NEW_PASSWORD,
        repeat: NEW_PASSWORD,
      });
      assert.equal(changed.status, 303);
      const page = await browser.get("/account");
      assert.match(page.body, WARNING);
      assert.match(page.body, /The password was changed\./);
    });
  });

  it("warns after a completed setup and not after a wrong token", async () => {
    await withWeb(
      async (web) => {
        const browser = new Browser(web.app);
        await browser.get("/setup");
        const token = tokenIn(web.log());
        await mkdir(web.audit.file);
        const form = (t: string) => ({ token: t, password: NEW_PASSWORD, repeat: NEW_PASSWORD });
        const wrong = await browser.post("/setup", form("0".repeat(32)));
        assert.equal(wrong.status, 401);
        assert.doesNotMatch(wrong.body, WARNING);
        assert.match(web.log(), /audit log could not be written/);
        assert.equal((await browser.post("/setup", form(token))).status, 303);
        assert.match((await browser.get("/")).body, WARNING);
      },
      { password: null },
    );
  });
});
