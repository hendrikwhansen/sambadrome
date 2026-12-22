import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Browser, PASSWORD, withWeb } from "../web.ts";

const NEW_PASSWORD = "another long password";

function form(fields: Record<string, string> = {}): Record<string, string> {
  return { current: PASSWORD, password: NEW_PASSWORD, repeat: NEW_PASSWORD, ...fields };
}

describe("change password", () => {
  it("redirects to the login when logged out", async () => {
    await withWeb(async ({ app }) => {
      const page = await new Browser(app).get("/account");
      assert.equal(page.status, 303);
      assert.equal(page.location, "/login");
    });
  });

  it("refuses a bad form and changes nothing", async () => {
    await withWeb(async ({ app, admin }) => {
      const browser = new Browser(app);
      await browser.logIn();
      const before = await admin.load();
      await browser.get("/account");

      assert.equal((await browser.post("/account", form({ _csrf: "nonsense" }))).status, 403);
      assert.equal((await browser.post("/account", form({ password: "short" }))).status, 422);
      const differs = await browser.post("/account", form({ repeat: "something else" }));
      assert.equal(differs.status, 422);
      assert.match(differs.body, /The passwords do not match\./);
      const wrong = await browser.post("/account", form({ current: "wrong" }));
      assert.equal(wrong.status, 401);
      assert.match(wrong.body, /The password is wrong\./);

      assert.deepEqual(await admin.load(), before);
    });
  });

  it("logs out the other browsers and keeps this one", async () => {
    await withWeb(async ({ app, log }) => {
      const first = new Browser(app);
      const second = new Browser(app);
      await first.logIn();
      await second.logIn();
      await first.get("/account");

      const changed = await first.post("/account", form());
      assert.equal(changed.status, 303);
      assert.equal(changed.location, "/account");
      const page = await first.get("/account");
      assert.equal(page.status, 200);
      assert.match(page.body, /The password was changed\./);
      assert.doesNotMatch((await first.get("/account")).body, /The password was changed\./);
      assert.equal((await first.get("/")).status, 200);

      const other = await second.get("/");
      assert.equal(other.status, 303);
      assert.equal(other.location, "/login");

      const fresh = new Browser(app);
      assert.equal((await fresh.logIn()).status, 401);
      assert.equal((await fresh.logIn(NEW_PASSWORD)).status, 303);

      assert.ok(!log().includes(PASSWORD));
      assert.ok(!log().includes(NEW_PASSWORD));
    });
  });

  it("blocks the address after 10 wrong passwords, but not the logged-in browser", async () => {
    await withWeb(async ({ app }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/account");
      for (let i = 0; i < 10; i++) {
        assert.equal((await browser.post("/account", form({ current: "wrong" }))).status, 401);
      }
      const blocked = await browser.post("/account", form());
      assert.equal(blocked.status, 429);
      assert.match(blocked.body, /Too many wrong attempts/);
      assert.doesNotMatch(blocked.body, /id="username-error"/);
      assert.equal((await browser.get("/")).status, 200);

      const other = new Browser(app);
      await other.get("/login");
      assert.equal((await other.post("/login", { password: PASSWORD })).status, 429);
    });
  });

  it("works when the limit for everyone is reached", async () => {
    await withWeb(async ({ app, admin, dir }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/account");
      // Wrong setup tokens count too, and are much faster to check than 100 wrong passwords.
      const file = join(dir, "admin.json");
      const saved = await readFile(file);
      await admin.remove();
      for (let i = 0; i < 10; i++) {
        const guesser = new Browser(app, `192.168.2.${i + 1}`);
        await guesser.get("/setup");
        for (let j = 0; j < 10; j++) {
          const page = await guesser.post("/setup", { ...form(), token: "wrong" });
          assert.equal(page.status, 401);
        }
      }
      await writeFile(file, saved);

      assert.equal((await new Browser(app, "192.168.1.51").logIn()).status, 429);
      const changed = await browser.post("/account", form());
      assert.equal(changed.status, 303);
      assert.equal(changed.location, "/account");
    });
  });

  it("redirects to the login when the password was changed after the form was opened", async () => {
    await withWeb(async ({ app, admin }) => {
      const browser = new Browser(app);
      await browser.logIn();
      await browser.get("/account");
      const current = await admin.load();
      assert.ok(current);
      const changed = await admin.changePassword(current, "changed elsewhere");

      const page = await browser.post("/account", form());
      assert.equal(page.status, 303);
      assert.equal(page.location, "/login");
      assert.equal((await admin.load())?.passwordHash, changed.passwordHash);
    });
  });
});
