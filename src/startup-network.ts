// Run by the s6 step init-samba as the user webui, before anything uses the network. Prints
// "<address> <interface>" for init-samba, or nothing when LAN_IP is not set.
import { networkInterfaces } from "node:os";
import { messageOf } from "./errors.ts";
import { interfaceOf } from "./network.ts";
import { readSettings } from "./settings.ts";

try {
  const { lanAddress } = readSettings(process.env);
  if (lanAddress !== undefined) {
    console.log(`${lanAddress} ${interfaceOf(lanAddress, networkInterfaces())}`);
  }
} catch (error) {
  console.error(`posh-samba: error: ${messageOf(error)}`);
  process.exitCode = 1;
}
