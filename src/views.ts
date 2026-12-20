import { join } from "node:path";
import { Eta } from "eta";
import type { FastifyInstance, FastifyReply } from "fastify";

declare module "fastify" {
  interface FastifyReply {
    /** Sends a page from src/views. The templates read the data, "csrf" and "loggedIn" from "it". */
    page(view: string, data?: object): FastifyReply;
  }
}

export function addViews(app: FastifyInstance): void {
  const eta = new Eta({ views: join(import.meta.dirname, "views"), cache: true });
  app.decorateReply("page", function (this: FastifyReply, view, data = {}) {
    const common = { csrf: this.generateCsrf(), loggedIn: this.request.admin !== null };
    return this.type("text/html; charset=utf-8").send(
      eta.render(`./${view}`, { ...common, ...data }),
    );
  });
}
