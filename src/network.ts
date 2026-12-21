import type { NetworkInterfaceInfo } from "node:os";
import type { Protocol } from "./settings.ts";

/** What os.networkInterfaces() returns: the addresses of every interface that is up. */
export type Interfaces = Readonly<Record<string, readonly NetworkInterfaceInfo[] | undefined>>;

/** The name of the interface that has the LAN address. Throws when the container has none. */
export function interfaceOf(address: string, interfaces: Interfaces): string {
  const found: string[] = [];
  for (const [label, addresses = []] of Object.entries(interfaces)) {
    // An extra address can have a label of its own, such as "eth0:1".
    const [name = label] = label.split(":", 1);
    for (const info of addresses) {
      if (info.internal || info.family !== "IPv4") continue;
      if (info.address === address) return name;
      found.push(`${info.address} (${name})`);
    }
  }
  throw new Error(
    `LAN_IP is ${address}, but the container does not have that address. It has: ${found.join(", ") || "none"}. LAN_IP needs network_mode: host in compose.yaml and the host's own LAN address`,
  );
}

const PROTOCOL_NAMES: Readonly<Record<Protocol, string>> = {
  wsd: "WS-Discovery (Windows)",
  mdns: "mDNS (macOS and Linux)",
};

/** The protocols as text, such as "WS-Discovery (Windows) and mDNS (macOS and Linux)". */
export function protocolNames(protocols: readonly Protocol[]): string {
  return protocols.map((protocol) => PROTOCOL_NAMES[protocol]).join(" and ");
}
