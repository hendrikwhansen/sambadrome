import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Config } from "../config/schema.ts";
import { detailOf, messageOf } from "../errors.ts";
import { protocolNames } from "../network.ts";
import { formatBytes } from "../samba/folder-size.ts";
import { connectionCells, openFileCells, readStatus } from "../samba/status.ts";
import { freeSpaceIn, listStorages, storageProblems } from "../samba/storages.ts";
import type { ServiceContext } from "../samba/transaction.ts";
import type { Settings } from "../settings.ts";
import { localTime } from "../time.ts";
import { sentence } from "./forms.ts";

/** Network discovery as the dashboard shows it. Undefined when it is off. */
type Discovery = { name: string; address: string | undefined; protocols: string } | undefined;

/** The storages with their free space, and what is wrong with them. */
async function storagePart(service: ServiceContext, config: Config) {
  const free = new Map<string, string>();
  // The free space of each disk is asked for as soon as its folders have been looked at, and not
  // after those of all disks. So several slow disks do not each add a second.
  const states = await listStorages(service, config, async ({ name, state }) => {
    if (state !== "available") return;
    const bytes = await freeSpaceIn(service, name);
    free.set(name, bytes === undefined ? "Not known" : formatBytes(bytes));
  });
  const storages = states.map(({ name, folder, state, shares }) => ({
    name,
    folder,
    free: free.get(name) ?? "–",
    shares: shares.length,
    state,
  }));
  return { storages, storageProblems: storageProblems(states).map(sentence) };
}

/**
 * The data for status.eta: Samba's status, the numbers of shares and users, and the server. A
 * status that cannot be read is a result, not an error. config.json is loaded when "loaded" is not
 * given.
 */
async function statusPart(
  request: FastifyRequest,
  service: ServiceContext,
  discovery: Discovery,
  loaded?: Config,
) {
  const updated = localTime(new Date());
  let config = loaded;
  let storage: Awaited<ReturnType<typeof storagePart>> = { storages: [], storageProblems: [] };
  try {
    config ??= await service.store.load();
    const counts = { shares: config.shares.length, users: config.users.length };
    // Before Samba's status, so that it is there also when the status cannot be read.
    storage = await storagePart(service, config);
    const status = await readStatus(service.smbctl, config);
    if (!status.running) return { running: false, ...counts, ...storage, discovery, updated };
    return {
      running: true,
      version: status.version,
      connections: status.connections.map(connectionCells),
      openFiles: status.openFiles.map(openFileCells),
      ...counts,
      ...storage,
      discovery,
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
    return {
      error: sentence(messageOf(error)),
      detail,
      detailId,
      shares: config?.shares.length,
      users: config?.users.length,
      ...storage,
      discovery,
      updated,
    };
  }
}

export function dashboardRoutes(
  app: FastifyInstance,
  service: ServiceContext,
  settings: Settings,
): void {
  // From the settings, so it never changes while the web UI runs. It does not say whether other
  // machines really find the server.
  const discovery: Discovery = settings.discovery && {
    name: settings.discovery.name,
    address: settings.lanAddress,
    protocols: protocolNames(settings.discovery.protocols),
  };

  app.get("/", async (request, reply) => {
    // A config.json that cannot be used gives the error page.
    const config = await service.store.load();
    const status = await statusPart(request, service, discovery, config);
    return reply.page("dashboard", { status });
  });

  // The page asks for this by itself, so it does not renew the session.
  app.get("/status", { config: { touch: false } }, async (request, reply) =>
    reply.part("status", { ...(await statusPart(request, service, discovery)), refresh: true }),
  );
}
