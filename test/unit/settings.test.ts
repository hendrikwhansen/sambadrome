import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auditLogMaxBytes, readSettings } from "../../src/settings.ts";

describe("WEBUI_URL", () => {
  it("accepts an origin and drops the last slash", () => {
    for (const [given, stored] of [
      ["http://192.168.1.10:8445", "http://192.168.1.10:8445"],
      ["https://nas.example.com/", "https://nas.example.com"],
      ["http://[fd00::1]:8445", "http://[fd00::1]:8445"],
    ] as const) {
      assert.equal(readSettings({ WEBUI_URL: given }).url, stored);
    }
  });

  for (const bad of [
    "http://:8445",
    "nas",
    "nas:8445",
    "ftp://nas",
    "http://nas/samba",
    "http://nas/?a",
    "http://nas/#a",
    "http://user:secret@nas",
  ]) {
    it(`refuses '${bad}'`, () => {
      assert.throws(
        () => readSettings({ WEBUI_URL: bad }),
        (error: Error) => /WEBUI_URL/.test(error.message) && !error.message.includes("secret"),
      );
    });
  }
});

describe("readSettings", () => {
  it("uses the defaults without variables", () => {
    assert.deepEqual(readSettings({}), {
      address: "0.0.0.0",
      port: 8080,
      lanAddress: undefined,
      discovery: undefined,
      sessionIdleMinutes: 60,
      sessionMaxMinutes: 720,
      trustedProxy: undefined,
      url: undefined,
      auditLogMaxBytes: 10485760,
    });
  });

  it("uses the defaults for empty variables", () => {
    assert.deepEqual(
      readSettings({
        WEBUI_ADDRESS: "",
        WEBUI_PORT: "",
        SESSION_IDLE_MINUTES: "",
        SESSION_MAX_MINUTES: "",
      }),
      {
        address: "0.0.0.0",
        port: 8080,
        lanAddress: undefined,
        discovery: undefined,
        sessionIdleMinutes: 60,
        sessionMaxMinutes: 720,
        trustedProxy: undefined,
        url: undefined,
        auditLogMaxBytes: 10485760,
      },
    );
  });

  it("accepts IP addresses and a port", () => {
    assert.equal(readSettings({ WEBUI_ADDRESS: "::" }).address, "::");
    assert.equal(readSettings({ WEBUI_ADDRESS: "192.168.1.10" }).address, "192.168.1.10");
    assert.equal(readSettings({ WEBUI_PORT: "1024" }).port, 1024);
    assert.equal(readSettings({ WEBUI_PORT: "65535" }).port, 65535);
  });

  it("refuses a name as address", () => {
    assert.throws(() => readSettings({ WEBUI_ADDRESS: "localhost" }), /WEBUI_ADDRESS/);
  });

  for (const port of ["0", "80", "65536", "8080x", "-1", "1e4", " 8080"]) {
    it(`refuses the port '${port}'`, () => {
      assert.throws(() => readSettings({ WEBUI_PORT: port }), /WEBUI_PORT/);
    });
  }

  it("accepts the session limits", () => {
    const settings = readSettings({ SESSION_IDLE_MINUTES: "1", SESSION_MAX_MINUTES: "43200" });
    assert.equal(settings.sessionIdleMinutes, 1);
    assert.equal(settings.sessionMaxMinutes, 43200);
  });

  for (const name of ["SESSION_IDLE_MINUTES", "SESSION_MAX_MINUTES"]) {
    for (const value of ["0", "x", "43201"]) {
      it(`refuses ${name} '${value}'`, () => {
        assert.throws(() => readSettings({ [name]: value }), new RegExp(name));
      });
    }
  }
});

describe("TRUSTED_PROXY", () => {
  for (const value of ["172.20.0.5", "172.20.0.0/16", "fd00::/8", "::1"]) {
    it(`accepts '${value}'`, () => {
      assert.equal(readSettings({ TRUSTED_PROXY: value }).trustedProxy, value);
    });
  }

  for (const value of [
    "caddy",
    "loopback",
    "true",
    "0.0.0.0/0",
    "::/0",
    "172.20.0.0/33",
    "172.20.0.0/",
    "172.20.0.0/255.255.0.0",
    "1.2.3.4,1.2.3.5",
    "fe80::1%eth0",
  ]) {
    it(`refuses '${value}'`, () => {
      assert.throws(() => readSettings({ TRUSTED_PROXY: value }), /TRUSTED_PROXY/);
    });
  }
});

describe("AUDIT_LOG_MAX_MB", () => {
  it("defaults to 10 MiB and accepts 1 to 1024", () => {
    assert.equal(auditLogMaxBytes({}), 10485760);
    assert.equal(readSettings({ AUDIT_LOG_MAX_MB: "1" }).auditLogMaxBytes, 1048576);
    assert.equal(readSettings({ AUDIT_LOG_MAX_MB: "1024" }).auditLogMaxBytes, 1073741824);
  });

  for (const bad of ["0", "1025", "1.5", "ten"]) {
    it(`refuses '${bad}'`, () => {
      assert.throws(
        () => readSettings({ AUDIT_LOG_MAX_MB: bad }),
        new Error(`AUDIT_LOG_MAX_MB must be a whole number from 1 to 1024, not '${bad}'`),
      );
    });
  }
});

describe("LAN_IP", () => {
  it("is accepted and is also the web UI's address", () => {
    for (const address of ["192.168.1.10", "10.0.0.5"]) {
      const settings = readSettings({ LAN_IP: address });
      assert.equal(settings.lanAddress, address);
      assert.equal(settings.address, address);
    }
  });

  it("is beaten by WEBUI_ADDRESS", () => {
    for (const address of ["127.0.0.1", "0.0.0.0"]) {
      const settings = readSettings({ LAN_IP: "192.168.1.10", WEBUI_ADDRESS: address });
      assert.equal(settings.address, address);
      assert.equal(settings.lanAddress, "192.168.1.10");
    }
  });

  it("counts an empty value as not set", () => {
    const settings = readSettings({ LAN_IP: "" });
    assert.equal(settings.lanAddress, undefined);
    assert.equal(settings.address, "0.0.0.0");
  });

  for (const bad of [
    "nas",
    "eth0",
    "192.168.1",
    "192.168.1.256",
    "192.168.001.010",
    "192.168.1.10/24",
    "192.168.1.10 192.168.1.11",
    "0.0.0.0",
    "127.0.0.1",
    "224.0.0.251",
    "255.255.255.255",
    "fd00::1",
  ]) {
    it(`refuses '${bad}'`, () => {
      assert.throws(() => readSettings({ LAN_IP: bad }), /LAN_IP/);
    });
  }
});

describe("DISCOVERY", () => {
  const lan = { LAN_IP: "192.168.1.10" };

  it("is off by default, for an empty value and for off", () => {
    for (const env of [{}, { DISCOVERY: "" }, { DISCOVERY: "off" }, { ...lan, DISCOVERY: "off" }]) {
      assert.equal(readSettings(env, "nas").discovery, undefined);
    }
  });

  it("ignores an unusable SERVER_NAME or host name when it is off", () => {
    assert.equal(readSettings({ SERVER_NAME: "a_b" }, "my_nas").discovery, undefined);
    assert.equal(readSettings({ DISCOVERY: "off", SERVER_NAME: "-a" }, "").discovery, undefined);
  });

  it("turns WS-Discovery on with LAN_IP", () => {
    assert.deepEqual(readSettings({ ...lan, DISCOVERY: "wsd" }, "nas").discovery, {
      name: "nas",
      protocols: ["wsd"],
    });
  });

  it("turns mDNS on, and both protocols with all", () => {
    assert.deepEqual(readSettings({ ...lan, DISCOVERY: "mdns" }, "nas").discovery?.protocols, [
      "mdns",
    ]);
    assert.deepEqual(readSettings({ ...lan, DISCOVERY: "all" }, "nas").discovery?.protocols, [
      "wsd",
      "mdns",
    ]);
  });

  it("refuses ALL and names the values", () => {
    assert.throws(
      () => readSettings({ ...lan, DISCOVERY: "ALL" }, "nas"),
      /DISCOVERY must be one of off, all, wsd, mdns/,
    );
  });

  for (const bad of ["true", "WSD", "1", "constructor"]) {
    it(`refuses '${bad}'`, () => {
      assert.throws(
        () => readSettings({ ...lan, DISCOVERY: bad }, "nas"),
        /DISCOVERY must be one of/,
      );
    });
  }

  it("needs LAN_IP", () => {
    assert.throws(() => readSettings({ DISCOVERY: "wsd" }, "nas"), /DISCOVERY needs LAN_IP/);
  });
});

describe("SERVER_NAME", () => {
  const env = { LAN_IP: "192.168.1.10", DISCOVERY: "wsd" };
  const name = (extra: Record<string, string>, hostName: string) =>
    readSettings({ ...env, ...extra }, hostName).discovery?.name;

  it("uses the part of the host name before the first dot", () => {
    assert.equal(name({}, "nas.example.com"), "nas");
  });

  it("prefers SERVER_NAME and keeps its case", () => {
    assert.equal(name({ SERVER_NAME: "Test-NAS" }, "nas"), "Test-NAS");
  });

  it("accepts 63 characters", () => {
    assert.equal(name({ SERVER_NAME: "a".repeat(63) }, "nas"), "a".repeat(63));
  });

  for (const bad of ["a".repeat(64), "a.b", "-a", "a-", "a_b", "a b", "abc\ndef"]) {
    it(`refuses SERVER_NAME ${JSON.stringify(bad)}`, () => {
      assert.throws(() => name({ SERVER_NAME: bad }, "nas"), /SERVER_NAME must be/);
    });
  }

  for (const hostName of ["my_nas", ""]) {
    it(`asks for SERVER_NAME when the host name is ${JSON.stringify(hostName)}`, () => {
      assert.throws(() => name({}, hostName), /host name .* Set SERVER_NAME/);
    });
  }
});
