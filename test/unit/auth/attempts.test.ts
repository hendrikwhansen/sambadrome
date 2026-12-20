import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import Fastify, { type FastifyRequest } from "fastify";
import { type Attempts, createAttempts } from "../../../src/auth/attempts.ts";

const MINUTE = 60_000;
const START = Date.UTC(2030, 0, 1, 12, 0, 0);

afterEach(() => mock.timers.reset());

function from(address: string): FastifyRequest {
  return { address, routeOptions: {} } as FastifyRequest;
}

async function withAttempts(run: (attempts: Attempts) => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ["Date"], now: START });
  const app = Fastify();
  try {
    await run(await createAttempts(app));
  } finally {
    await app.close();
  }
}

describe("attempts per address", () => {
  it("refuses the eleventh attempt and allows it again after 15 minutes", async () => {
    await withAttempts(async (attempts) => {
      const request = from("192.168.1.5");
      for (let i = 0; i < 10; i++) assert.equal(await attempts.take(request), 0);
      mock.timers.tick(5 * MINUTE);
      assert.equal(await attempts.take(request), 600);
      mock.timers.tick(10 * MINUTE - 1000);
      assert.ok((await attempts.take(request)) > 0);
      mock.timers.tick(1000);
      assert.equal(await attempts.take(request), 0);
    });
  });

  it("does not let a blocked address use up the total", async () => {
    await withAttempts(async (attempts) => {
      for (let i = 0; i < 200; i++) await attempts.take(from("192.168.1.5"));
      assert.equal(await attempts.take(from("192.168.1.6")), 0);
    });
  });

  it("never blocks attempts that are given back", async () => {
    await withAttempts(async (attempts) => {
      const request = from("192.168.1.5");
      for (let i = 0; i < 150; i++) {
        assert.equal(await attempts.take(request), 0);
        await attempts.giveBack(request);
      }
      // They did not use up the total either.
      assert.equal(await attempts.take(from("192.168.1.6")), 0);
    });
  });

  it("counts an IPv6 /64 network and IPv4-mapped addresses as one", async () => {
    await withAttempts(async (attempts) => {
      for (let i = 0; i < 5; i++) await attempts.take(from(`2001:db8:1:2::${i + 1}`));
      for (let i = 0; i < 5; i++) await attempts.take(from(`2001:db8:1:2:aaaa::${i + 1}`));
      assert.ok((await attempts.take(from("2001:db8:1:2::99"))) > 0);
      assert.equal(await attempts.take(from("2001:db8:1:3::1")), 0);

      for (let i = 0; i < 5; i++) await attempts.take(from("::ffff:192.168.1.5"));
      for (let i = 0; i < 5; i++) await attempts.take(from("192.168.1.5"));
      assert.ok((await attempts.take(from("::ffff:192.168.1.5"))) > 0);
    });
  });
});

describe("attempts in total", () => {
  it("refuses a new address after 100 attempts, unless logged in", async () => {
    await withAttempts(async (attempts) => {
      for (let i = 0; i < 100; i++) {
        assert.equal(await attempts.take(from(`10.0.${Math.floor(i / 10)}.${i % 10}`)), 0);
      }
      const refused = from("192.168.1.7");
      assert.ok((await attempts.take(refused)) > 0);
      // The refused attempt was not counted for the address.
      for (let i = 0; i < 10; i++) {
        assert.equal(await attempts.take(refused, { loggedIn: true }), 0);
      }
      assert.ok((await attempts.take(refused, { loggedIn: true })) > 0);
    });
  });
});
