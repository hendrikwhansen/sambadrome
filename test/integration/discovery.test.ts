import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { LanStack, waitFor } from "./harness.ts";

const SERVICES = ["s6-linux-init-shutdownd", "s6rc-fdholder", "s6rc-oneshot-runner"];

async function services(stack: LanStack): Promise<string[]> {
  const list = (await stack.samba("ls", "/run/service")).stdout.split("\n").filter(Boolean);
  return list.filter((name) => !SERVICES.includes(name)).sort();
}

/** The user and process ID of the first process whose command line matches. */
async function processOf(stack: LanStack, pattern: string): Promise<{ user: string; pid: string }> {
  const pid = (await stack.samba("pgrep", "-o", "-f", pattern)).stdout.trim();
  const user = (await stack.samba("stat", "-c", "%U", `/proc/${pid}`)).stdout.trim();
  return { user, pid };
}

const WSDD = "^python3 /usr/bin/wsdd";
const SMBD = "^smbd --foreground";

describe("DISCOVERY=wsd", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "wsd", TEST_SERVER_NAME: "Test-NAS" });
  const found = () => stack.probe("neighbour", "wsd");
  const expected = [`${stack.address} Test-NAS/Workgroup:WORKGROUP`];

  before(async () => {
    await stack.up();
    await waitFor("wsdd", async () => (await found()).length > 0);
  });
  after(() => stack.destroy());

  it("shows the server to the LAN only", async () => {
    assert.deepEqual(await found(), expected);
    assert.deepEqual(await stack.probe("stranger", "wsd"), []);
  });

  it("runs only wsdd, without root, on the LAN address and its multicast group", async () => {
    assert.deepEqual(await services(stack), ["smbd", "webui", "wsdd"]);
    assert.equal((await processOf(stack, WSDD)).user, "wsdd");
    const listening = await stack.listening();
    for (const port of ["tcp X:445", "tcp X:8080", "tcp X:5357", "udp X:3702"]) {
      assert.ok(listening.includes(port.replace("X", stack.address)), `${port} in ${listening}`);
    }
    for (const line of listening) {
      const own = line.includes(` ${stack.address}:`) || line === "udp 239.255.255.250:3702";
      assert.ok(own, line);
    }
  });

  it("starts wsdd again when it stops, and smbd keeps running", async () => {
    const smbd = await processOf(stack, SMBD);
    const wsdd = await processOf(stack, WSDD);
    await stack.samba("kill", "-9", wsdd.pid);
    await waitFor("a new wsdd", async () => {
      const { pid } = await processOf(stack, WSDD);
      return pid !== "" && pid !== wsdd.pid;
    });
    await waitFor("wsdd to answer", async () => (await found()).length > 0);
    assert.deepEqual(await processOf(stack, SMBD), smbd);
  });

  it("still works after a restart", async () => {
    await stack.restart();
    await waitFor("wsdd", async () => (await found()).length > 0);
    assert.deepEqual(await found(), expected);
  });
});
