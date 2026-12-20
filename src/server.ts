// The web UI. Run by the s6 service webui as the user webui.
import { buildApp } from "./app.ts";
import { AdminStore } from "./auth/admin-store.ts";
import { loadSessionKey } from "./auth/session-key.ts";
import { SetupMode } from "./auth/setup-mode.ts";
import { FileLock } from "./config/lock.ts";
import { ConfigStore } from "./config/store.ts";
import { messageOf } from "./errors.ts";
import { readSettings } from "./settings.ts";

try {
  const settings = readSettings(process.env);
  const admin = new AdminStore("/data/config", new FileLock("/run/posh-samba"));
  const setup = new SetupMode({ admin, log: (line) => console.log(line), url: settings.url });
  const app = await buildApp({
    settings,
    store: new ConfigStore("/data/config"),
    setup,
    admin,
    sessionKey: await loadSessionKey("/data/config"),
    log: process.stdout,
  });
  await app.listen({ host: settings.address, port: settings.port });
  // Writes the setup token to the log, now and soon after reset-admin. Problems are logged too.
  const check = () => setup.check().catch(() => {});
  await check();
  setInterval(check, 1000).unref();
  // Lets requests finish before the container stops.
  process.once("SIGTERM", () => app.close());
} catch (error) {
  console.error(`posh-samba: error: the web UI cannot start: ${messageOf(error)}`);
  process.exit(1);
}
