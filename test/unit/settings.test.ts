import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSettings } from "../../src/settings.ts";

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
      sessionIdleMinutes: 60,
      sessionMaxMinutes: 720,
      trustedProxy: undefined,
      url: undefined,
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
        sessionIdleMinutes: 60,
        sessionMaxMinutes: 720,
        trustedProxy: undefined,
        url: undefined,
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
