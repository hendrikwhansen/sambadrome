// The web UI. Run by the s6 service webui as the user webui.
import { buildApp } from "./app.ts";
import { messageOf } from "./errors.ts";
import { readSettings } from "./settings.ts";

try {
  const settings = readSettings(process.env);
  const app = await buildApp({ log: process.stdout });
  await app.listen({ host: settings.address, port: settings.port });
  // Lets requests finish before the container stops.
  process.once("SIGTERM", () => app.close());
} catch (error) {
  console.error(`posh-samba: error: the web UI cannot start: ${messageOf(error)}`);
  process.exit(1);
}
