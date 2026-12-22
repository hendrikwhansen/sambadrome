import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { LanStack, waitFor } from "./harness.ts";

// These always run.
const SERVICES = ["s6-linux-init-shutdownd", "s6rc-fdholder", "s6rc-oneshot-runner", "smbctl"];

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
const AVAHI = "^avahi-daemon: running";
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

  it("logs what the server announces", async () => {
    assert.match(
      await stack.logs(),
      /network discovery is on: the server announces itself as Test-NAS with WS-Discovery \(Windows\)/,
    );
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

describe("DISCOVERY=all", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "all", TEST_SERVER_NAME: "Test-NAS" });
  const browse = () => stack.probe("neighbour", "browse", "_smb._tcp.local");
  const expected = () => [
    "Test-NAS._smb._tcp.local SRV 445 Test-NAS.local",
    `Test-NAS.local A ${stack.address}`,
    "_smb._tcp.local PTR Test-NAS._smb._tcp.local",
  ];

  before(async () => {
    await stack.up();
    await waitFor("avahi", async () => (await browse()).length > 0);
  });
  after(() => stack.destroy());

  it("announces only SMB, to the LAN only", async () => {
    assert.deepEqual(await browse(), expected());
    assert.deepEqual(await stack.probe("neighbour", "browse", "_services._dns-sd._udp.local"), [
      "_services._dns-sd._udp.local PTR _smb._tcp.local",
    ]);
    assert.deepEqual(await stack.probe("stranger", "browse", "_smb._tcp.local"), []);
    assert.deepEqual(await stack.probe("neighbour", "wsd"), [
      `${stack.address} Test-NAS/Workgroup:WORKGROUP`,
    ]);
  });

  it("runs both daemons without root", async () => {
    assert.deepEqual(await services(stack), ["avahi", "smbd", "webui", "wsdd"]);
    assert.equal((await processOf(stack, AVAHI)).user, "avahi");
    assert.equal((await processOf(stack, WSDD)).user, "wsdd");
    const elsewhere = (await stack.listening()).filter(
      (line) => !line.includes(` ${stack.address}:`),
    );
    assert.deepEqual(elsewhere, ["udp 0.0.0.0:5353", "udp 239.255.255.250:3702"]);
  });

  it("announces only the LAN address when the interface has another one", async () => {
    const second = stack.address.replace(/\d+$/, (last) => String(Number(last) + 2));
    const links = (await stack.samba("ip", "-4", "-o", "addr")).stdout;
    const device = links.split("\n").find((line) => line.includes(` ${stack.address}/`));
    const name = device?.split(/\s+/)[1] ?? "";
    const add = ["ip", "addr", "add", `${second}/28`, "dev", name];
    const added = await stack.compose(["exec", "-T", "--privileged", "samba", ...add]);
    assert.equal(added.code, 0, added.stderr);
    // Avahi notices a new address after about 3 seconds. Asking sooner passes even when
    // it would announce the new address too (publish-addresses=yes).
    await new Promise((resolve) => setTimeout(resolve, 5000));
    assert.deepEqual(await stack.probe("neighbour", "address", "Test-NAS.local"), [
      `Test-NAS.local A ${stack.address}`,
    ]);
  });

  it("starts Avahi again when it is killed", async () => {
    const { pid } = await processOf(stack, AVAHI);
    await stack.samba("kill", "-9", pid);
    await waitFor("a new avahi-daemon", async () => {
      const now = (await processOf(stack, AVAHI)).pid;
      return now !== "" && now !== pid;
    });
    await waitFor("avahi to answer", async () => (await browse()).length > 0);
    assert.deepEqual(await browse(), expected());
  });
});

describe("DISCOVERY=mdns", () => {
  const stack = new LanStack({ TEST_DISCOVERY: "mdns", TEST_SERVER_NAME: "Test-NAS" });
  const browse = () => stack.probe("neighbour", "browse", "_smb._tcp.local");

  before(async () => {
    await stack.up();
    await waitFor("avahi", async () => (await browse()).length > 0);
  });
  after(() => stack.destroy());

  it("runs Avahi and not wsdd", async () => {
    assert.deepEqual(await services(stack), ["avahi", "smbd", "webui"]);
    assert.ok((await browse()).includes(`Test-NAS.local A ${stack.address}`));
    assert.deepEqual(await stack.probe("neighbour", "wsd"), []);
  });
});
