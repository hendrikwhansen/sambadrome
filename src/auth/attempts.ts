import rateLimit, { normalizeIP } from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";

const WINDOW = 15 * 60_000;
const PER_ADDRESS = 10;
const IN_TOTAL = 100;

/**
 * Counts wrong passwords and setup tokens, for all forms together. An attempt is counted before
 * the password is checked and given back when it was right, so that many at once cannot slip through.
 */
export interface Attempts {
  /**
   * Counts an attempt. Returns 0 when it may go on, or the number of seconds to wait.
   * With `loggedIn`, the limit for everyone does not apply, only the one for the address.
   */
  take(request: FastifyRequest, options?: { loggedIn?: boolean }): Promise<number>;
  giveBack(request: FastifyRequest): Promise<void>;
}

export async function createAttempts(app: FastifyInstance): Promise<Attempts> {
  await app.register(rateLimit, { global: false });
  const perAddress = app.createRateLimit({
    max: PER_ADDRESS,
    timeWindow: WINDOW,
    keyGenerator: (request) => normalizeIP(request.address),
  });
  const inTotal = app.createRateLimit({
    max: IN_TOTAL,
    timeWindow: WINDOW,
    keyGenerator: () => "all",
  });
  const secondsToWait = async (limit: typeof perAddress, request: FastifyRequest) => {
    const state = await limit(request);
    return !state.isAllowed && state.isExceeded ? state.ttlInSeconds : 0;
  };
  return {
    async take(request, { loggedIn = false } = {}) {
      // A blocked address does not count in the total. Otherwise it could lock out everyone.
      const address = await secondsToWait(perAddress, request);
      if (address > 0) return address;
      const total = await secondsToWait(inTotal, request);
      if (total === 0 || loggedIn) return 0;
      await perAddress(request, { refund: true });
      return total;
    },
    async giveBack(request) {
      await perAddress(request, { refund: true });
      await inTotal(request, { refund: true });
    },
  };
}
