import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Browser, LanStack } from "./harness.ts";

const stack = new LanStack();
const browser = new Browser(stack);
const password = "admin first pw+1";

before(async () => {
  await stack.up();
  const [, token = ""] = /setup token: ([0-9a-f]{32})/.exec(await stack.logs()) ?? [];
  await browser.get("/setup");
  const done = await browser.post("/setup", { token, password, repeat: password });
  assert.equal(done.status, 303, "setup");
});
after(() => stack.destroy());

async function assertBound(): Promise<void> {
  const conf = await stack.samba("cat", "/etc/samba/smb.conf");
  assert.ok(
    conf.stdout.includes(
      `   fruit:veto_appledouble = no\n   interfaces = ${stack.address}\n   bind interfaces only = yes\n`,
    ),
    conf.stdout,
  );
  assert.deepEqual(await stack.listening(), [
    `tcp ${stack.address}:445`,
    `tcp ${stack.address}:8080`,
  ]);
}

describe("LAN_IP", () => {
  it("keeps smbd and the web UI on the LAN address", async () => {
    await assertBound();
    assert.match(
      await stack.logs(),
      new RegExp(`SMB only listens on ${stack.address} \\(interface eth\\d\\)`),
    );
  });

  it("runs no discovery service, because DISCOVERY is not set", async () => {
    const list = (await stack.samba("ls", "/run/service")).stdout;
    assert.doesNotMatch(list, /wsdd/);
    assert.doesNotMatch(list, /avahi/);
  });

  it("writes the address where only root can change it", async () => {
    const stat = await stack.samba(
      "stat",
      "-c",
      "%U:%G %a",
      "/run/sambadrome-network",
      "/run/sambadrome-network/lan-address",
    );
    assert.equal(stat.stdout, "root:root 755\nroot:root 644\n");
  });

  it("keeps the address after a change in the web UI and with the CLI", async () => {
    await browser.get("/shares/_new");
    const web = await browser.post("/shares", { name: "Web", path: "web", comment: "" });
    assert.equal(web.status, 303, web.body);
    await assertBound();
    const cli = await stack.samba("sambadrome", "share", "add", "Cli");
    assert.equal(cli.code, 0, cli.stderr);
    await assertBound();
    const conf = (await stack.samba("cat", "/etc/samba/smb.conf")).stdout;
    assert.match(conf, /^\[Web\]$/m);
    assert.match(conf, /^\[Cli\]$/m);
  });

  it("keeps the address after a restart", async () => {
    await stack.restart();
    await assertBound();
  });
});
