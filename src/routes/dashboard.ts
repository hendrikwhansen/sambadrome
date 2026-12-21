import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "../config/schema.ts";
import { detailOf, messageOf } from "../errors.ts";
import { protocolNames } from "../network.ts";
import {
  CONNECTION_COLUMNS,
  connectionCells,
  OPEN_FILE_COLUMNS,
  openFileCells,
  readStatus,
} from "../samba/status.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import type { Settings } from "../settings.ts";
import { localTime } from "../time.ts";
import { sentence } from "./forms.ts";

/** The data for status.eta. A status that cannot be read is a result, not an error. */
async function statusPart(request: FastifyRequest, service: ServiceContext, config?: Config) {
  const updated = localTime(new Date());
  try {
    const status = await readStatus(service.smbctl, config ?? (await service.store.load()));
    if (!status.running) return { running: false, updated };
    return {
      running: true,
      version: status.version,
      connectionColumns: CONNECTION_COLUMNS,
      connections: status.connections.map(connectionCells),
      openFileColumns: OPEN_FILE_COLUMNS,
      openFiles: status.openFiles.map(openFileCells),
      updated,
    };
  } catch (error) {
    const detail = detailOf(error);
    if (detail === undefined) request.log.warn(messageOf(error));
    else request.log.warn({ original: detail }, messageOf(error));
    // The id changes with the text, so htmx keeps an opened "Details" only for the same text.
    const detailId =
      detail === undefined
        ? undefined
        : `status-detail-${createHash("sha256").update(detail).digest("hex").slice(0, 12)}`;
    return { error: sentence(messageOf(error)), detail, detailId, updated };
  }
}

export function dashboardRoutes(
  app: FastifyInstance,
  service: ServiceContext,
  settings: Settings,
): void {
  // From the settings, so it never changes while the web UI runs. It does not say whether other
  // machines really find the server.
  const discovery = settings.discovery && {
    name: settings.discovery.name,
    address: settings.lanAddress,
    protocols: protocolNames(settings.discovery.protocols),
  };

  app.get("/", async (request, reply) => {
    const config = await service.store.load();
    const status = await statusPart(request, service, config);
    return reply.page("dashboard", {
      shares: config.shares.length,
      users: config.users.length,
      status,
      discovery,
    });
  });

  // The page asks for this by itself, so it does not renew the session.
  app.get("/status", { config: { touch: false } }, async (request, reply) =>
    reply.part("status", await statusPart(request, service)),
  );
}
