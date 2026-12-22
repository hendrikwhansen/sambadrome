// The web UI. Run by the s6 service webui as the user webui.
import { buildApp } from "./app.ts";
import { containerAuditLog } from "./audit/audit-log.ts";
import { AdminStore } from "./auth/admin-store.ts";
import { loadSessionKey } from "./auth/session-key.ts";
import { SetupMode } from "./auth/setup-mode.ts";
import { messageOf } from "./errors.ts";
import { containerService } from "./samba/service.ts";
import { readSettings } from "./settings.ts";

try {
  const settings = readSettings(process.env);
  const service = containerService(process.env);
  const admin = new AdminStore("/data/config", service.lock);
  const setup = new SetupMode({ admin, log: (line) => console.log(line), url: settings.url });
  const app = await buildApp({
    settings,
    service,
    setup,
    admin,
    audit: containerAuditLog(process.env),
    sessionKey: await loadSessionKey("/data/config"),
    log: process.stdout,
  });
  await app.listen({ host: settings.address, port: settings.port });
  // Writes the setup token to the log, now and soon after reset-admin. Problems are logged too.
  const check = () => setup.check().catch(() => {});
  await check();
  setInterval(check, 1000).unref();
  // Lets requests finish before the container stops.
  process.once("SIGTERM", () => {
    app.close();
    // A request that never ends must not keep the container from stopping.
    setTimeout(() => app.server.closeAllConnections(), 1000).unref();
  });
} catch (error) {
  console.error(`sambadrome: error: the web UI cannot start: ${messageOf(error)}`);
  process.exit(1);
}
