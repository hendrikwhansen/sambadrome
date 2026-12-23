import type { FastifyInstance } from "fastify";
import { AUDIT_ACTIONS, type AuditEntry } from "../audit/audit-log.ts";
import { localTime } from "../time.ts";

const PAGE_SIZE = 50;

interface AuditQuery {
  Querystring: { action?: unknown; target?: unknown; page?: unknown };
}

function describe(entry: AuditEntry) {
  const who =
    entry.source === "cli"
      ? "command line"
      : entry.address
        ? `admin from ${entry.address}`
        : "admin";
  const level = entry.level ? `${entry.action} ${entry.level}` : entry.action;
  const files = {
    deleting: "file deletion started",
    deleted: "files deleted",
    kept: "files kept",
    partly: "files partly deleted",
  };
  const action = entry.files ? `${level}, ${files[entry.files]}` : level;
  return {
    time: localTime(new Date(entry.time)),
    who,
    action,
    target: entry.target ?? "",
    ok: entry.result === "ok",
    error: entry.error ?? "",
    original: entry.original,
  };
}

export function auditRoutes(app: FastifyInstance): void {
  app.get<AuditQuery>("/audit", async (request, reply) => {
    const query = request.query;
    const action =
      typeof query.action === "string" &&
      (AUDIT_ACTIONS as readonly string[]).includes(query.action)
        ? query.action
        : "";
    const target = typeof query.target === "string" ? query.target.trim().slice(0, 100) : "";
    const wanted =
      typeof query.page === "string" && /^\d{1,6}$/.test(query.page)
        ? Math.max(1, Number(query.page))
        : 1;

    const needle = target.toLowerCase();
    const filtered = (await app.audit.read()).filter(
      (entry) =>
        (action === "" || entry.action === action) &&
        (needle === "" || (entry.target ?? "").toLowerCase().includes(needle)),
    );
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const page = Math.min(wanted, pages);
    const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(describe);

    const pageUrl = (n: number): string => {
      const params = new URLSearchParams();
      if (action) params.set("action", action);
      if (target) params.set("target", target);
      if (n !== 1) params.set("page", String(n));
      const text = params.toString();
      return text ? `/audit?${text}` : "/audit";
    };

    return reply.page("audit", {
      rows,
      actions: AUDIT_ACTIONS,
      action,
      target,
      page,
      pages,
      total: filtered.length,
      newer: page > 1 ? pageUrl(page - 1) : undefined,
      older: page < pages ? pageUrl(page + 1) : undefined,
    });
  });
}
