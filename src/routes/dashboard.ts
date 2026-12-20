import type { FastifyInstance } from "fastify";
import type { ConfigStore } from "../config/store.ts";

export function dashboardRoutes(app: FastifyInstance, store: ConfigStore): void {
  app.get("/", async (_request, reply) => {
    const { shares, users } = await store.load();
    return reply.page("dashboard", { shares: shares.length, users: users.length });
  });

  // A placeholder until task 04.5.
  app.get("/shares", (_request, reply) => reply.page("shares"));
}
