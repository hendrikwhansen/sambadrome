import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.ts";

async function start(): Promise<{ app: FastifyInstance; lines: string[] }> {
  const lines: string[] = [];
  const app = await buildApp({ log: { write: (line) => lines.push(line) } });
  app.get("/boom", () => {
    throw new Error("secret detail");
  });
  app.post("/form", (request, reply) => reply.send(JSON.stringify(request.body)));
  return { app, lines };
}

function assertHeaders(headers: Record<string, unknown>): void {
  assert.match(String(headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "same-origin");
}

const FORM = { "content-type": "application/x-www-form-urlencoded" };

describe("the web server", () => {
  it("answers / with 200", async () => {
    const { app } = await start();
    const response = await app.inject({ url: "/" });
    assert.equal(response.statusCode, 200);
    assertHeaders(response.headers);
  });

  it("answers an unknown page with 404", async () => {
    const { app } = await start();
    const response = await app.inject({ url: "/nothing" });
    assert.equal(response.statusCode, 404);
    assert.match(String(response.headers["content-type"]), /^text\/html/);
    assertHeaders(response.headers);
  });

  it("answers an address that cannot be decoded with 400", async () => {
    const { app } = await start();
    const response = await app.inject({ url: "/%ff" });
    assert.equal(response.statusCode, 400);
    assert.match(String(response.headers["content-type"]), /^text\/plain/);
    assertHeaders(response.headers);
  });

  it("hides the text of an error", async () => {
    const { app, lines } = await start();
    const response = await app.inject({ url: "/boom" });
    assert.equal(response.statusCode, 500);
    assertHeaders(response.headers);
    assert.ok(!response.body.includes("secret detail"));
    assert.ok(lines.some((line) => line.includes("secret detail")));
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
    assertHeaders(response.headers);
  });

  it("reads a form", async () => {
    const { app } = await start();
    const response = await app.inject({
      method: "POST",
      url: "/form",
      headers: FORM,
      payload: "a=b+c",
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), { a: "b c" });
    assertHeaders(response.headers);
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
    assertHeaders(response.headers);
  });

  it("logs one line per request, without query string and form contents", async () => {
    const { app, lines } = await start();
    await app.inject({ url: "/?token=hunter2" });
    await app.inject({ method: "POST", url: "/form", headers: FORM, payload: "password=hunter3" });
    const requests = lines.filter((line) => line.includes('"msg":"request"'));
    assert.equal(requests.length, 2);
    const log = lines.join("");
    assert.ok(!log.includes("hunter2"));
    assert.ok(!log.includes("hunter3"));
    assert.ok(!log.includes("token="));
    assert.equal(JSON.parse(requests[0] as string).path, "/");
  });
});
