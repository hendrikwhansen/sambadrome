import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { run } from "../../../src/cli/run.ts";
import { Browser, withWeb } from "../web.ts";

const ADMIN_ONE = "first admin secret";
const ADMIN_TWO = "second admin secret";
const SMB_WEB = "smb web secret 123";
const SMB_CLI = "smb cli secret 456";
const WRONG = "wrong guess 789";

const sessionValue = (browser: Browser): string =>
  decodeURIComponent(browser.cookie.slice(browser.cookie.indexOf("=") + 1));

test("no password, token, hash, session ID, session cookie or CSRF token reaches the logs", async () => {
  await withWeb(
    async (web) => {
      const browser = new Browser(web.app);
      const sessions: string[] = [];
      const hashes: string[] = [];
      const readAdmin = async (): Promise<void> => {
        const admin = JSON.parse(await readFile(join(web.dir, "admin.json"), "utf8"));
        hashes.push(admin.passwordHash, admin.sessionId);
      };

      await browser.get("/setup");
      const token = /setup token: ([0-9a-f]{32})/.exec(web.log())?.[1] ?? "";
      assert.match(token, /^[0-9a-f]{32}$/);
      const form = (t: string, password: string) => ({ token: t, password, repeat: password });
      assert.equal((await browser.post("/setup", form("0".repeat(32), ADMIN_ONE))).status, 401);
      assert.equal((await browser.post("/setup", form(token, ADMIN_ONE))).status, 303);
      sessions.push(sessionValue(browser));
      await readAdmin();

      await browser.get("/");
      assert.equal((await browser.post("/logout")).status, 303);

      assert.equal((await browser.logIn(WRONG)).status, 401);
      assert.equal((await browser.post("/login", { password: ADMIN_ONE })).status, 303);
      sessions.push(sessionValue(browser));

      await browser.get("/account");
      const changed = await browser.post("/account", {
        current: ADMIN_ONE,
        password: ADMIN_TWO,
        repeat: ADMIN_TWO,
      });
      assert.equal(changed.status, 303);
      sessions.push(sessionValue(browser));
      await readAdmin();

      await browser.get("/users/_new");
      const created = await browser.post("/users", {
        name: "carol",
        password: SMB_WEB,
        repeat: SMB_WEB,
      });
      assert.equal(created.status, 303, created.body);
      const csrf = browser.csrf;

      const code = await run(["user", "passwd", "carol"], {
        admin: web.admin,
        audit: web.audit,
        service: web.service,
        readPassword: async () => SMB_CLI,
        stdout: () => {},
        stderr: () => {},
      });
      assert.equal(code, 0);

      const audit = await readFile(web.audit.file, "utf8");
      const log = web
        .log()
        .split("\n")
        .filter((line) => !line.includes("setup token:"))
        .join("\n");
      const secrets = [
        token,
        ADMIN_ONE,
        ADMIN_TWO,
        SMB_WEB,
        SMB_CLI,
        WRONG,
        csrf,
        ...sessions,
        ...hashes,
      ];
      assert.equal(sessions.length, 3);
      assert.equal(hashes.length, 4);
      for (const secret of secrets) assert.notEqual(secret, "");
      assert.ok(browser.csrf !== "");
      for (const secret of secrets) {
        const forms = new Set([
          secret,
          encodeURIComponent(secret),
          encodeURIComponent(secret).replaceAll("%20", "+"),
        ]);
        for (const form of forms) {
          assert.ok(!audit.includes(form), "the audit log has a secret");
          assert.ok(!log.includes(form), "the log has a secret");
        }
      }

      const actions = new Set(
        audit
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l).action),
      );
      for (const action of [
        "setup",
        "login",
        "logout",
        "admin.passwd",
        "user.add",
        "user.passwd",
      ]) {
        assert.ok(actions.has(action), action);
      }
    },
    { password: null },
  );
});
