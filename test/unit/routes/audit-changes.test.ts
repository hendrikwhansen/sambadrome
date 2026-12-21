import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { describe, it } from "node:test";
import type { Config } from "../../../src/config/schema.ts";
import { Browser, type TestWeb, withWeb } from "../web.ts";

const createdAt = "2026-12-18T10:00:00Z";

const config: Config = {
  version: 1,
  revision: 4,
  shares: [
    {
      name: "Data",
      path: "data",
      comment: "",
      browseable: true,
      readOnly: false,
      access: [{ user: "bob", level: "r" }],
    },
  ],
  users: [
    { name: "alice", enabled: true, createdAt },
    { name: "bob", enabled: true, createdAt },
  ],
};

async function start(run: (browser: Browser, web: TestWeb) => Promise<void>): Promise<void> {
  await withWeb(
    async (web) => {
      const browser = new Browser(web.app);
      await browser.logIn();
      // The login has its own entry. These tests are about the change.
      await rm(web.audit.file, { force: true });
      await browser.get("/users");
      await run(browser, web);
    },
    { config },
  );
}

const passwords = { password: "secret123", repeat: "secret123" };

const routes: [string, string, Record<string, string>, object][] = [
  ["/users", "POST", { name: "carol", ...passwords }, { action: "user.add", target: "carol" }],
  ["/users/alice/password", "POST", passwords, { action: "user.passwd", target: "alice" }],
  ["/users/alice/enable", "POST", {}, { action: "user.enable", target: "alice" }],
  ["/users/alice/disable", "POST", {}, { action: "user.disable", target: "alice" }],
  ["/users/alice/delete", "POST", {}, { action: "user.del", target: "alice" }],
  ["/shares", "POST", { name: "Media" }, { action: "share.add", target: "Media" }],
  ["/shares/Data/edit", "POST", { comment: "x" }, { action: "share.edit", target: "Data" }],
  ["/shares/Data/delete", "POST", {}, { action: "share.del", target: "Data" }],
  [
    "/shares/Data/access",
    "POST",
    { user: "alice", level: "rw" },
    { action: "access.grant", target: "Data/alice", level: "rw" },
  ],
  [
    "/shares/Data/access/remove",
    "POST",
    { user: "bob" },
    { action: "access.revoke", target: "Data/bob" },
  ],
];

describe("audit entries for web changes", () => {
  for (const [url, , fields, expected] of routes) {
    it(`${url} writes one entry`, async () => {
      await start(async (browser, { audit }) => {
        const page = await browser.post(url, { ...fields, revision: "4" });
        assert.equal(page.status, 303, page.body);
        const entries = await audit.read();
        assert.equal(entries.length, 1);
        assert.deepEqual(
          { ...entries[0], time: undefined },
          {
            time: undefined,
            actor: "admin",
            source: "web",
            address: "192.168.1.50",
            result: "ok",
            ...expected,
          },
        );
      });
    });
  }

  it("writes a failed entry with the plain and the original text", async () => {
    await start(async (browser, { audit, service }) => {
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares", { name: "Media", revision: "4" });
      assert.equal(page.status, 500);
      const entries = await audit.read();
      assert.equal(entries.length, 1);
      assert.equal(entries[0]?.result, "failed");
      assert.equal(entries[0]?.action, "share.add");
      assert.match(entries[0]?.error ?? "", /Samba's configuration check/);
      assert.equal(entries[0]?.original, "testparm rejected smb.conf: bad line");
    });
  });

  it("writes no entry for a refused change", async () => {
    await start(async (browser, { audit }) => {
      const sent = { ...passwords, revision: "4" };
      assert.equal((await browser.post("/users", { name: "-x", ...sent })).status, 422);
      assert.equal((await browser.post("/users", { name: "alice", ...sent })).status, 409);
      assert.equal(
        (await browser.post("/users", { name: "dave", ...sent, revision: "3" })).status,
        409,
      );
      assert.equal((await browser.post("/users/nobody/enable", { revision: "4" })).status, 404);
      assert.equal(
        (await browser.post("/users", { name: "dave", ...sent, _csrf: "nonsense" })).status,
        403,
      );
      assert.deepEqual(await audit.read(), []);
    });
  });

  it("keeps the change and warns when the entry cannot be written", async () => {
    await start(async (browser, { audit, store, log }) => {
      await mkdir(audit.file);
      const page = await browser.post("/users", { name: "carol", ...passwords, revision: "4" });
      assert.equal(page.status, 303);
      assert.ok((await store.load()).users.some((user) => user.name === "carol"));
      const next = await browser.get(page.location ?? "/users");
      assert.match(next.body, /Warning: the audit log could not be written:/);
      assert.match(log(), /audit log could not be written/);
    });
  });

  it("warns on the form page when a rolled-back change cannot be written", async () => {
    await start(async (browser, { audit, service }) => {
      await mkdir(audit.file);
      service.fail("apply", 1, "testparm rejected smb.conf: bad line");
      const page = await browser.post("/shares", { name: "Media", revision: "4" });
      assert.equal(page.status, 500);
      assert.match(page.body, /Warning: the audit log could not be written:/);
    });
  });
});
