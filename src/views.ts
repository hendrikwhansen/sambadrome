import { join } from "node:path";
import { Eta } from "eta";
import type { FastifyInstance, FastifyReply } from "fastify";
import { describeNotice } from "./samba/notices.ts";

declare module "fastify" {
  interface FastifyReply {
    /** Sends a page from src/views. The templates read the data, "csrf", "notice", "notices", "loggedIn" and "path" from "it". */
    page(view: string, data?: object): FastifyReply;
  }
}

export function addViews(app: FastifyInstance): void {
  const eta = new Eta({ views: join(import.meta.dirname, "views"), cache: true });
  app.decorateReply("page", function (this: FastifyReply, view, data = {}) {
    const { session } = this.request;
    const notice = session.get("notice");
    if (notice !== undefined) session.set("notice", undefined);
    const notices = session.get("notices") ?? [];
    if (notices.length > 0) session.set("notices", undefined);
    const common = {
      notice,
      notices: notices.map((item) => ({ level: item.level, ...describeNotice(item) })),
      csrf: this.generateCsrf(),
      loggedIn: this.request.admin !== null,
      path: this.request.url.split("?", 1)[0],
    };
    return this.type("text/html; charset=utf-8").send(
      eta.render(`./${view}`, { ...common, ...data }),
    );
  });
}
