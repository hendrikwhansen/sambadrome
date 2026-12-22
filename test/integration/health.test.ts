import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { LanStack, waitFor } from "./harness.ts";

const stack = new LanStack({ TEST_HEALTH_INTERVAL: "1s" });

before(() => stack.up());
after(() => stack.destroy());

/** What Docker shows: "starting", "healthy" or "unhealthy". */
async function health(): Promise<string> {
  const list = await stack.compose(["ps", "--format", "json", "samba"]);
  return JSON.parse(list.stdout).Health;
}
const waitForHealth = (wanted: string) =>
  waitFor(`the container to be ${wanted}`, async () => (await health()) === wanted);

/** Stops ("-wD -d") or starts ("-u") one s6 service. */
async function service(name: string, ...options: string[]): Promise<void> {
  const result = await stack.samba("s6-svc", ...options, `/run/service/${name}`);
  assert.equal(result.code, 0, result.stderr);
}

describe("the health check", () => {
  it("is healthy with LAN_IP", async () => {
    await waitForHealth("healthy");
  });

  // Nothing listens on this port, so the message says which address was asked.
  for (const [address, asked] of [
    ["", stack.address],
    ["0.0.0.0", "127.0.0.1"],
    ["::", "[::1]"],
    ["::1", "[::1]"],
  ] as const) {
    it(`asks ${asked} when WEBUI_ADDRESS is "${address}"`, async () => {
      const env = ["-e", "WEBUI_PORT=9090", "-e", `WEBUI_ADDRESS=${address}`];
      const command = ["exec", "-T", ...env, "samba", "/usr/local/bin/healthcheck"];
      const result = await stack.compose(command);
      assert.equal(result.code, 1);
      assert.equal(result.stdout, `the web UI does not answer on ${asked}, port 9090\n`);
    });
  }

  for (const [name, message] of [
    ["smbd", /^smbd does not answer$/m],
    ["webui", /^the web UI does not answer on 198\.\d+\.\d+\.\d+, port 8080$/m],
  ] as const) {
    it(`is unhealthy while ${name} is stopped`, async () => {
      await service(name, "-wD", "-d");
      const result = await stack.samba("/usr/local/bin/healthcheck");
      assert.equal(result.code, 1);
      assert.match(result.stdout, message);
      await waitForHealth("unhealthy");
      await service(name, "-u");
      await waitForHealth("healthy");
    });
  }

  it("leaves no trace in the logs", async () => {
    assert.doesNotMatch(await stack.logs(), /logo\.svg/);
    const audit = await stack.samba("cat", "/data/config/audit.log");
    assert.equal(audit.stdout, "");
  });
});
