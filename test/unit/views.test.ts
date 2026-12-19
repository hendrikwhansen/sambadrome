import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.ts";

const VIEWS = join(import.meta.dirname, "..", "..", "src", "views");
const FORM = { "content-type": "application/x-www-form-urlencoded" };

async function start(): Promise<{ app: FastifyInstance; lines: string[] }> {
  const lines: string[] = [];
  const app = await buildApp({ log: { write: (line) => lines.push(line) } });
  app.get("/boom", () => {
    throw new Error("secret detail");
  });
  app.post("/form", (_request, reply) => reply.send("ok"));
  return { app, lines };
}

function title(body: string): string {
  return /<title>(.*?)<\/title>/.exec(body)?.[1] ?? "";
}

describe("pages", () => {
  it("shows / as an HTML page", async () => {
    const { app } = await start();
    const response = await app.inject({ url: "/" });
    assert.equal(response.statusCode, 200);
    assert.match(String(response.headers["content-type"]), /^text\/html/);
    assert.equal(title(response.body), "Home - posh-samba");
    assert.equal(response.headers["cache-control"], "no-store");
  });

  it("shows an unknown page as an HTML page with 404", async () => {
    const { app } = await start();
    const response = await app.inject({ url: "/nothing" });
    assert.equal(response.statusCode, 404);
    assert.match(String(response.headers["content-type"]), /^text\/html/);
    assert.equal(title(response.body), "Page not found - posh-samba");
  });

  it("shows a failing route as an HTML page with 500, without the error text", async () => {
    const { app, lines } = await start();
    const response = await app.inject({ url: "/boom" });
    assert.equal(response.statusCode, 500);
    assert.equal(title(response.body), "Something went wrong - posh-samba");
    assert.ok(!response.body.includes("secret detail"));
    assert.ok(lines.some((line) => line.includes("secret detail")));
  });

  it("refuses a form over 16 kB with 413", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/form",
      headers: FORM,
      payload: `a=${"x".repeat(17 * 1024)}`,
    });
    assert.equal(response.statusCode, 413);
    assert.equal(title(response.body), "The request was refused - posh-samba");
    assert.match(response.body, /The form is too large\./);
  });

  it("refuses JSON with 415", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/form",
      headers: { "content-type": "application/json" },
      payload: "{}",
    });
    assert.equal(response.statusCode, 415);
    assert.match(response.body, /The request could not be understood\./);
  });
});

describe("static files", () => {
  it("serves every file that the layout links to", async () => {
    const { app } = await start();
    const page = await app.inject({ url: "/" });
    const paths = [...page.body.matchAll(/(?:href|src)="(\/public\/[^"]+)"/g)].map((m) => m[1]);
    assert.equal(paths.length, 3);
    for (const path of paths) {
      const response = await app.inject({ url: path as string });
      assert.equal(response.statusCode, 200, path);
      const expected = path?.endsWith(".js") ? /^text\/javascript/ : /^text\/css/;
      assert.match(String(response.headers["content-type"]), expected, path);
      const cache = String(response.headers["cache-control"]);
      if (path?.endsWith("app.css")) assert.equal(cache, "no-cache");
      else assert.match(cache, /immutable/);
    }
  });

  it("loads nothing from other servers", async () => {
    const { app } = await start();
    const page = await app.inject({ url: "/" });
    assert.ok(!/(?:href|src)="(?:https?:)?\/\//.test(page.body));
  });

  it("serves nothing else", async () => {
    const { app } = await start();
    for (const url of ["/public/", "/public/../package.json", "/public/app.css.map"]) {
      const response = await app.inject({ url });
      assert.equal(response.statusCode, 404, url);
    }
  });

  it("does not log a request for a static file", async () => {
    const { app, lines } = await start();
    await app.inject({ url: "/public/app.css" });
    assert.equal(lines.filter((line) => line.includes('"msg":"request"')).length, 0);
  });
});

describe("the form field", () => {
  async function field(data: object): Promise<string> {
    const { app } = await start();
    app.get("/field", (_request, reply) => reply.page("field", data));
    return (await app.inject({ url: "/field" })).body;
  }

  it("escapes label, value and error", async () => {
    const body = await field({
      name: "user",
      type: "text",
      label: "<b>Name</b>",
      value: 'a"b<b>',
      error: '<b>bad</b> "x"',
    });
    assert.ok(!body.includes("<b>"));
    assert.match(body, /&lt;b&gt;Name&lt;\/b&gt;/);
    assert.match(body, /value="a&quot;b&lt;b&gt;"/);
    assert.match(body, /&lt;b&gt;bad&lt;\/b&gt; &quot;x&quot;/);
  });

  it("connects an error to its field", async () => {
    const body = await field({ name: "user", type: "text", label: "User", error: "Wrong." });
    assert.match(body, /aria-invalid="true"/);
    assert.match(body, /aria-describedby="user-error"/);
    assert.match(body, /<small id="user-error">Wrong\.<\/small>/);
  });

  it("has neither without an error", async () => {
    const body = await field({ name: "user", type: "text", label: "User" });
    assert.ok(!body.includes("aria-invalid"));
    assert.ok(!body.includes("aria-describedby"));
  });
});

describe("the templates", () => {
  for (const file of readdirSync(VIEWS)) {
    it(`${file} has no inline script, inline style or event attribute`, () => {
      const text = readFileSync(join(VIEWS, file), "utf8");
      assert.ok(!/style\s*=/i.test(text), "style attribute");
      assert.ok(!/<style/i.test(text), "style element");
      assert.ok(!/javascript:/i.test(text), "javascript: URL");
      assert.ok(!/\son[a-z]+\s*=/i.test(text), "event attribute");
      assert.ok(!/<script(?![^>]*\ssrc=)/i.test(text), "inline script");
    });
  }
});
