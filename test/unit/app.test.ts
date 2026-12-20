import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Browser, type TestWeb, withWeb } from "./web.ts";

/** Runs a test with a logged-in browser and the routes /boom and /form. */
async function start(run: (browser: Browser, web: TestWeb) => Promise<void>): Promise<void> {
  await withWeb(async (web) => {
    web.app.get("/boom", () => {
      throw new Error("secret detail");
    });
    web.app.post("/form", (request, reply) => reply.send(JSON.stringify(request.body)));
    const browser = new Browser(web.app);
    await browser.logIn();
    await browser.get("/");
    await run(browser, web);
  });
}

function assertHeaders(headers: Record<string, unknown>): void {
  assert.match(String(headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "same-origin");
}

describe("the web server", () => {
  it("answers / with 200", async () => {
    await start(async (browser) => {
      const response = await browser.get("/");
      assert.equal(response.status, 200);
      assertHeaders(response.headers);
    });
  });

  it("answers an unknown page with 404", async () => {
    await start(async (browser) => {
      const response = await browser.get("/nothing");
      assert.equal(response.status, 404);
      assert.match(String(response.headers["content-type"]), /^text\/html/);
      assertHeaders(response.headers);
    });
  });

  it("answers an address that cannot be decoded with 400", async () => {
    await start(async (browser) => {
      const response = await browser.get("/%ff");
      assert.equal(response.status, 400);
      assert.match(String(response.headers["content-type"]), /^text\/plain/);
      assertHeaders(response.headers);
    });
  });

  it("hides the text of an error", async () => {
    await start(async (browser, web) => {
      const response = await browser.get("/boom");
      assert.equal(response.status, 500);
      assertHeaders(response.headers);
      assert.ok(!response.body.includes("secret detail"));
      assert.ok(web.log().includes("secret detail"));
    });
  });

  it("refuses JSON with 415", async () => {
    await start(async (browser) => {
      const response = await browser.post("/form", {}, { "content-type": "application/json" });
      assert.equal(response.status, 415);
      assertHeaders(response.headers);
    });
  });

  it("reads a form", async () => {
    await start(async (browser) => {
      const response = await browser.post("/form", { a: "b c" });
      assert.equal(response.status, 200);
      assert.equal(JSON.parse(response.body).a, "b c");
      assertHeaders(response.headers);
    });
  });

  it("refuses a form over 16 kB with 413", async () => {
    await start(async (browser) => {
      const response = await browser.post("/form", { a: "x".repeat(17 * 1024) });
      assert.equal(response.status, 413);
      assertHeaders(response.headers);
    });
  });

  it("logs one line per request, without query string and form contents", async () => {
    await start(async (browser, web) => {
      const before = web
        .log()
        .split("\n")
        .filter((l) => l.includes('"msg":"request"')).length;
      await browser.get("/?token=hunter2");
      await browser.post("/form", { password: "hunter3" });
      const requests = web
        .log()
        .split("\n")
        .filter((l) => l.includes('"msg":"request"'));
      assert.equal(requests.length - before, 2);
      assert.ok(!web.log().includes("hunter2"));
      assert.ok(!web.log().includes("hunter3"));
      assert.ok(!web.log().includes("token="));
      assert.equal(JSON.parse(requests[before] as string).path, "/");
    });
  });
});
