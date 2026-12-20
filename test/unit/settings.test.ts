import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readSettings } from "../../src/settings.ts";

describe("readSettings", () => {
  it("uses the defaults without variables", () => {
    assert.deepEqual(readSettings({}), {
      address: "0.0.0.0",
      port: 8080,
      sessionIdleMinutes: 60,
      sessionMaxMinutes: 720,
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
      { address: "0.0.0.0", port: 8080, sessionIdleMinutes: 60, sessionMaxMinutes: 720 },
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
