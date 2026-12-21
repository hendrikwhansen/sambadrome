import assert from "node:assert/strict";
import type { NetworkInterfaceInfo } from "node:os";
import { describe, it } from "node:test";
import { type Interfaces, interfaceOf, protocolNames } from "../../src/network.ts";

function info(address: string, family: "IPv4" | "IPv6" = "IPv4", internal = false) {
  return { address, family, internal } as NetworkInterfaceInfo;
}

describe("interfaceOf", () => {
  it("finds the interface", () => {
    const interfaces: Interfaces = {
      lo: [info("127.0.0.1", "IPv4", true)],
      eth0: [info("172.18.0.2")],
      eth1: [info("192.168.1.10")],
    };
    assert.equal(interfaceOf("192.168.1.10", interfaces), "eth1");
  });

  it("removes the label of an extra address", () => {
    assert.equal(interfaceOf("192.168.1.11", { "eth0:1": [info("192.168.1.11")] }), "eth0");
  });

  it("ignores IPv6 and internal addresses", () => {
    const interfaces: Interfaces = {
      lo: [info("192.168.1.10", "IPv4", true)],
      eth0: [info("192.168.1.10", "IPv6")],
    };
    assert.throws(() => interfaceOf("192.168.1.10", interfaces), /does not have that address/);
  });

  it("names the address, network_mode: host and the addresses it has", () => {
    const interfaces: Interfaces = {
      lo: [info("127.0.0.1", "IPv4", true)],
      eth0: [info("172.18.0.2"), info("fe80::1", "IPv6")],
      eth1: [info("172.19.0.2")],
    };
    assert.throws(
      () => interfaceOf("192.168.1.10", interfaces),
      (error: Error) =>
        error.message.includes("LAN_IP is 192.168.1.10") &&
        error.message.includes("172.18.0.2 (eth0), 172.19.0.2 (eth1)") &&
        error.message.includes("network_mode: host") &&
        !error.message.includes("127.0.0.1") &&
        !error.message.includes("fe80"),
    );
  });

  it("says none when there is no address", () => {
    assert.throws(() => interfaceOf("192.168.1.10", {}), /It has: none\./);
  });
});

describe("protocolNames", () => {
  it("names one protocol", () => {
    assert.equal(protocolNames(["wsd"]), "WS-Discovery (Windows)");
  });

  it("joins two protocols", () => {
    assert.equal(
      protocolNames(["wsd", "mdns"]),
      "WS-Discovery (Windows) and mDNS (macOS and Linux)",
    );
  });
});
