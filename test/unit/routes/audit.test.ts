import assert from "node:assert/strict";
import { appendFile, writeFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { NewAuditEntry } from "../../../src/audit/audit-log.ts";
import { Browser, type TestWeb, withWeb } from "../web.ts";

const ORIGINAL_TZ = process.env.TZ;

beforeEach(() => {
  process.env.TZ = "UTC";
});
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

const web1: NewAuditEntry = {
  actor: "admin",
  source: "web",
  address: "192.168.1.50",
  action: "share.add",
  target: "t",
  result: "ok",
};

async function loggedIn(web: TestWeb): Promise<Browser> {
  const browser = new Browser(web.app);
  assert.equal((await browser.logIn()).status, 303);
  return browser;
}

function line(entry: object): string {
  return `${JSON.stringify(entry)}\n`;
}

/** The start of a row in the table of entries. */
const ROW = '<tr><th scope="row" class="mono">';

function count(body: string, text: string): number {
  return body.split(text).length - 1;
}

describe("the audit log page", () => {
  it("shows 50 entries per page, newest first, with paging links", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      for (let i = 0; i < 120; i++) await web.audit.append({ ...web1, target: `t-${i}` });
      const first = await browser.get("/audit?action=share.add");
      assert.equal(first.status, 200);
      assert.equal(count(first.body, ROW), 50);
      assert.ok(first.body.indexOf(">t-119<") < first.body.indexOf(">t-118<"));
      assert.match(first.body, /href="\/audit\?action=share\.add&amp;page=2">Older entries/);
      assert.doesNotMatch(first.body, /Newer entries/);
      const last = await browser.get("/audit?action=share.add&page=3");
      assert.equal(count(last.body, ROW), 20);
      assert.match(last.body, />t-0</);
      assert.match(last.body, /Page 3 of 3 \(120 entries\)\./);
      assert.match(last.body, /href="\/audit\?action=share\.add&amp;page=2">Newer entries/);
      assert.doesNotMatch(last.body, /Older entries/);
    });
  });

  it("shows no page navigation when there is a single page", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      for (let i = 0; i < 3; i++) await web.audit.append({ ...web1, target: `t-${i}` });
      const body = (await browser.get("/audit")).body;
      assert.match(body, /Page 1 of 1 \(4 entries\)\./);
      assert.doesNotMatch(body, /<nav aria-label="Pages"/);
      for (let i = 3; i < 60; i++) await web.audit.append({ ...web1, target: `t-${i}` });
      assert.match((await browser.get("/audit")).body, /<nav aria-label="Pages"/);
    });
  });

  it("filters by action and by target and keeps the filter in the links", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      for (let i = 0; i < 120; i++) await web.audit.append({ ...web1, target: `t-${i}` });
      await web.audit.append({ ...web1, action: "user.add", target: "alice" });
      const byAction = await browser.get("/audit?action=user.add");
      assert.match(byAction.body, /<option value="user\.add" selected>/);
      assert.equal(count(byAction.body, ROW), 1);
      const byTarget = await browser.get("/audit?target=T-11");
      assert.equal(count(byTarget.body, ROW), 11);
      assert.match(byTarget.body, />t-110</);
      assert.match(byTarget.body, /value="T-11"/);
      const both = await browser.get("/audit?action=share.add&target=t-");
      assert.match(both.body, /href="\/audit\?action=share\.add&amp;target=t-&amp;page=2"/);
    });
  });

  it("reads the rotated file after the current one and skips bad lines", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      const at = (target: string) => line({ ...web1, time: "2026-01-01T00:00:00.000Z", target });
      await writeFile(web.audit.rotated, at("old-one") + at("old-two"));
      await appendFile(web.audit.file, "not json\n");
      await appendFile(web.audit.file, at("new-one"));
      const page = await browser.get("/audit?action=share.add");
      const order = ["new-one", "old-two", "old-one"].map((t) => page.body.indexOf(`>${t}<`));
      assert.ok(order.every((n) => n > 0));
      assert.deepEqual(
        order,
        [...order].sort((a, b) => a - b),
      );
    });
  });

  it("shows times in the time zone of the container", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      await appendFile(
        web.audit.file,
        line({ ...web1, time: "2026-12-21T13:03:05.123Z", target: "zoned" }),
      );
      assert.match((await browser.get("/audit?target=zoned")).body, /2026-12-21 13:03:05/);
      process.env.TZ = "Europe/Copenhagen";
      assert.match((await browser.get("/audit?target=zoned")).body, /2026-12-21 14:03:05/);
    });
  });

  it("shows who, the action with its level and the result of an entry", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      await web.audit.append({ ...web1, target: "web-entry" });
      await web.audit.append({
        ...web1,
        actor: "cli",
        source: "cli",
        address: undefined,
        target: "cli-entry",
      });
      await web.audit.append({ ...web1, action: "access.grant", level: "rw", target: "grant" });
      await web.audit.append({
        ...web1,
        target: "bad",
        result: "failed",
        error: "something went wrong",
        original: "raw samba text",
      });
      const body = (await browser.get("/audit")).body;
      const who = '<td class="muted" data-label="Who">';
      assert.ok(
        body.includes(`share.add</td><td>web-entry</td>${who}admin from 192.168.1.50</td>`),
      );
      assert.ok(body.includes(`share.add</td><td>cli-entry</td>${who}command line</td>`));
      assert.match(body, /access\.grant rw/);
      assert.match(body, /<td><span class="tag ok">OK<\/span><\/td>/);
      assert.match(
        body,
        /<span class="tag bad">Failed<\/span> something went wrong<details><summary>Details<\/summary><pre><code>raw samba text</,
      );
    });
  });

  it("says what happened to the files of a deleted share", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      const del = { ...web1, action: "share.del" as const };
      await web.audit.append({ ...del, files: "deleting", target: "d" });
      await web.audit.append({ ...del, files: "deleted", target: "a" });
      await web.audit.append({ ...del, files: "kept", target: "b" });
      await web.audit.append({ ...del, files: "partly", target: "c" });
      await web.audit.append({ ...del, target: "old" });
      const body = (await browser.get("/audit")).body;
      assert.ok(body.includes("share.del, file deletion started</td><td>d</td>"));
      assert.ok(body.includes("share.del, files deleted</td><td>a</td>"));
      assert.ok(body.includes("share.del, files kept</td><td>b</td>"));
      assert.ok(body.includes("share.del, files partly deleted</td><td>c</td>"));
      assert.ok(body.includes("share.del</td><td>old</td>"));
    });
  });

  it("escapes the target", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      await web.audit.append({ ...web1, target: "<b>x</b>" });
      const body = (await browser.get("/audit")).body;
      assert.match(body, /&lt;b&gt;x/);
      assert.doesNotMatch(body, /<b>x/);
    });
  });

  it("handles invalid query values", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      for (let i = 0; i < 60; i++) await web.audit.append({ ...web1, target: `t-${i}` });
      const unknown = await browser.get("/audit?action=nope");
      assert.equal(unknown.status, 200);
      assert.match(unknown.body, /Page 1 of 2 \(61 entries\)/);
      assert.match((await browser.get("/audit?page=abc")).body, /Page 1 of 2/);
      assert.match((await browser.get("/audit?page=999")).body, /Page 2 of 2/);
      assert.equal((await browser.get("/audit?action=a&action=b&page=1&page=2")).status, 200);
    });
  });

  it("says when nothing matches", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      assert.match(
        (await browser.get("/audit?target=nothing")).body,
        /No entries match the filter\./,
      );
    });
  });

  it("is in the menu, works without JavaScript and needs the login", async () => {
    await withWeb(async (web) => {
      const browser = await loggedIn(web);
      const body = (await browser.get("/audit")).body;
      assert.match(body, /<a href="\/audit" aria-current="page">.*<span>Audit log<\/span><\/a>/);
      assert.equal(count(body, "<script"), 1);
      assert.match(body, /<form method="get" action="\/audit"/);
      const anonymous = await new Browser(web.app).get("/audit");
      assert.equal(anonymous.status, 303);
      assert.equal(anonymous.location, "/login");
    });
  });
});
