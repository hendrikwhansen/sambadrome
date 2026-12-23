// Run by the s6 step init-samba as the user webui, before smbd starts.
import { stat } from "node:fs/promises";
import { shareFolder, storageOf } from "./config/schema.ts";
import { ConfigError } from "./config/store.ts";
import { detailOf } from "./errors.ts";
import { protocolNames } from "./network.ts";
import { containerService } from "./samba/service.ts";
import { renderSmbConf } from "./samba/smb-conf.ts";
import { listStorages, realFolder, storageProblem } from "./samba/storages.ts";
import { readSettings } from "./settings.ts";

async function main(): Promise<void> {
  const { lanAddress, discovery } = readSettings(process.env);
  const service = containerService(process.env);
  const { store, smbctl, storages } = service;
  const config = await store.loadOrCreate();
  for (const warning of await smbctl.syncUsers(config.users))
    console.warn(`sambadrome: ${warning}`);
  const smbConf = renderSmbConf(config, {
    lanAddress,
    storages: storages.map((storage) => storage.name),
  });
  for (const warning of await smbctl.apply(smbConf)) console.warn(`sambadrome: ${warning}`);
  const states = await listStorages(service, config);
  for (const storage of states) {
    const problem = storageProblem(storage);
    if (problem !== undefined) console.warn(`sambadrome: warning: ${problem}`);
  }
  const empty = new Set(states.filter(({ state }) => state === "empty").map(({ name }) => name));
  for (const share of config.shares) {
    const real = realFolder(storages, share);
    // The warning for its storage names the share.
    if (real === undefined || empty.has(storageOf(share))) continue;
    const missing = await stat(real).then(
      (info) => !info.isDirectory(),
      (error: NodeJS.ErrnoException) => error.code === "ENOENT" || error.code === "ENOTDIR",
    );
    if (missing) {
      console.warn(
        `sambadrome: warning: the folder ${shareFolder(share)} of share '${share.name}' does not exist. Is a disk not mounted?`,
      );
    }
  }
  console.log(
    `sambadrome: configuration loaded (shares: ${config.shares.length}, users: ${config.users.length})`,
  );
  if (discovery !== undefined) {
    console.log(
      `sambadrome: network discovery is on: the server announces itself as ${discovery.name} with ${protocolNames(discovery.protocols)}`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error(`sambadrome: error: ${error instanceof Error ? error.message : String(error)}`);
  for (const line of (detailOf(error) ?? "").split("\n")) {
    if (line.trim() !== "") console.error(`sambadrome: detail: ${line}`);
  }
  if (error instanceof ConfigError) {
    console.error(
      "sambadrome: the file has not been changed. Fix it or restore a backup, then start the container again",
    );
  }
  process.exitCode = 1;
}
