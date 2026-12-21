// Run by the s6 step init-samba as the user webui, before anything uses the network. Prints
// "<address> <interface> [<server name>]" for init-samba, or nothing when LAN_IP is not set. The
// name is only there when discovery is on.
import { networkInterfaces } from "node:os";
import { messageOf } from "./errors.ts";
import { interfaceOf } from "./network.ts";
import { readSettings } from "./settings.ts";

try {
  const { lanAddress, discovery } = readSettings(process.env);
  if (lanAddress !== undefined) {
    const parts = [lanAddress, interfaceOf(lanAddress, networkInterfaces())];
    if (discovery !== undefined) parts.push(discovery.name);
    console.log(parts.join(" "));
  }
} catch (error) {
  console.error(`posh-samba: error: ${messageOf(error)}`);
  process.exitCode = 1;
}
