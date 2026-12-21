// Run by the s6 step init-samba as the user webui, before smbd starts.
import { stat } from "node:fs/promises";
import { ConfigError, ConfigStore } from "./config/store.ts";
import { detailOf } from "./errors.ts";
import { protocolNames } from "./network.ts";
import { renderSmbConf } from "./samba/smb-conf.ts";
import { Smbctl } from "./samba/smbctl.ts";
import { readSettings } from "./settings.ts";

async function main(): Promise<void> {
  // Read here, so that a wrong value stops the container instead of only the web UI.
  const { lanAddress, discovery } = readSettings(process.env);
  const store = new ConfigStore("/data/config");
  const smbctl = new Smbctl();
  const config = await store.loadOrCreate();
  for (const warning of await smbctl.syncUsers(config.users))
    console.warn(`posh-samba: ${warning}`);
  await smbctl.apply(renderSmbConf(config, lanAddress));
  for (const share of config.shares) {
    const folder = `/shares/${share.path}`;
    const missing = await stat(folder).then(
      (info) => !info.isDirectory(),
      (error: NodeJS.ErrnoException) => error.code === "ENOENT" || error.code === "ENOTDIR",
    );
    if (missing) {
      console.warn(
        `posh-samba: warning: the folder ${folder} of share '${share.name}' does not exist. Is a disk not mounted?`,
      );
    }
  }
  console.log(
    `posh-samba: configuration loaded (shares: ${config.shares.length}, users: ${config.users.length})`,
  );
  if (discovery !== undefined) {
    console.log(
      `posh-samba: network discovery is on: the server announces itself as ${discovery.name} with ${protocolNames(discovery.protocols)}`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error(`posh-samba: error: ${error instanceof Error ? error.message : String(error)}`);
  for (const line of (detailOf(error) ?? "").split("\n")) {
    if (line.trim() !== "") console.error(`posh-samba: detail: ${line}`);
  }
  if (error instanceof ConfigError) {
    console.error(
      "posh-samba: the file has not been changed. Fix it or restore a backup, then start the container again",
    );
  }
  process.exitCode = 1;
}
