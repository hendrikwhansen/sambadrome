import { join } from "node:path";
import { Eta } from "eta";
import type { FastifyInstance, FastifyReply } from "fastify";
import { describeNotice } from "./samba/notices.ts";

declare module "fastify" {
  interface FastifyReply {
    /** Sends a page from src/views. The templates read the data, "csrf", "notice", "notices", "loggedIn", "currentPage" and "serverName" from "it". */
    page(view: string, data?: object): FastifyReply;
    /**
     * Sends a part of a page without layout, messages or CSRF token. It does not read or write the
     * session, so the request does not renew it.
     */
    part(view: string, data?: object): FastifyReply;
  }
}

/** serverName: shown in the bar at the top, when network discovery is on. */
export function addViews(app: FastifyInstance, options: { serverName?: string } = {}): void {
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
      serverName: options.serverName,
      // The address of the page, for the navigation. Not "path", which is a field of the form for a
      // new share: the data of the page wins over these.
      currentPage: this.request.url.split("?", 1)[0],
    };
    const html = eta.render(`./${view}`, { ...common, ...data });
    const target = this.request.headers["hx-target"];
    if (target !== undefined) {
      // The messages are at the top, and the administrator has scrolled down to what was clicked.
      if (this.statusCode >= 400 || notices.length > 0) {
        this.header("hx-reswap", "outerHTML show:window:top");
      }
      // htmx would look for a part that this page does not have, such as on an error page.
      if (!html.includes(`id="${target}"`)) {
        this.headers({ "hx-retarget": "main", "hx-reselect": "main" });
      }
    }
    return this.type("text/html; charset=utf-8").send(html);
  });
  app.decorateReply("part", function (this: FastifyReply, view, data = {}) {
    return this.type("text/html; charset=utf-8").send(eta.render(`./${view}`, data));
  });
}
