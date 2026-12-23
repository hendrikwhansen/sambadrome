import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { docker, LanStack, Stack } from "./harness.ts";

const root = join(import.meta.dirname, "..", "..");

/** The bits of the capabilities in the Linux kernel. */
const BITS: Readonly<Record<string, number>> = {
  CHOWN: 0,
  DAC_OVERRIDE: 1,
  FOWNER: 3,
  KILL: 5,
  SETGID: 6,
  SETUID: 7,
  NET_BIND_SERVICE: 10,
  SYS_CHROOT: 18,
};

interface Privileges {
  cap_drop?: string[];
  cap_add?: string[];
  security_opt?: string[];
}

/** The privileges of a service as Docker Compose reads them, from the text of a compose file. */
async function privileges(text: string, service: string): Promise<Privileges> {
  const env = {
    ...process.env,
    LAN_IP: "192.168.1.10",
    TEST_LAN_IP: "198.18.0.10",
    TEST_LAN_SUBNET: "198.18.0.0/28",
  };
  const args = ["compose", "-p", "sambadrome-config", "-f", "-", "config", "--format", "json"];
  const result = await docker(args, text, env);
  assert.equal(result.code, 0, result.stderr);
  const { cap_drop, cap_add, security_opt } = JSON.parse(result.stdout).services[service];
  return { cap_drop, cap_add: cap_add?.sort(), security_opt };
}

/** The first compose file in a Markdown document that has a service named sambadrome. */
function composeIn(markdown: string): string {
  const blocks = [...markdown.matchAll(/^```yaml\n([\s\S]*?)^```$/gm)].map((match) => match[1]);
  const block = blocks.find((text) => text?.includes("\n  sambadrome:\n"));
  assert.ok(block, "no compose file in the document");
  return block;
}

const read = (path: string) => readFile(join(root, path), "utf8");

describe("the documented privileges", () => {
  it("are the ones the tests run with", async () => {
    const example = await privileges(await read("compose.example.yaml"), "sambadrome");
    assert.deepEqual(example, {
      cap_drop: ["ALL"],
      cap_add: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"],
      security_opt: ["no-new-privileges:true"],
    });
    const same: [string, string, string][] = [
      ["test/integration/compose.yaml", await read("test/integration/compose.yaml"), "samba"],
      [
        "test/integration/compose.delete.yaml",
        await read("test/integration/compose.delete.yaml"),
        "samba",
      ],
      [
        "test/integration/compose.storage.yaml",
        await read("test/integration/compose.storage.yaml"),
        "samba",
      ],
      ["README.md", composeIn(await read("README.md")), "sambadrome"],
      ["VISION.md", composeIn(await read("VISION.md")), "sambadrome"],
    ];
    for (const [file, text, service] of same) {
      assert.deepEqual(await privileges(text, service), example, file);
    }
  });

  it("are the ones the tests run with, for host networking", async () => {
    const example = await privileges(await read("compose.discovery.example.yaml"), "sambadrome");
    assert.deepEqual(example.cap_add, Object.keys(BITS).sort());
    const lan = await privileges(await read("test/integration/compose.lan.yaml"), "samba");
    assert.deepEqual(lan, example);
  });
});

for (const [name, stack, capabilities] of [
  ["the ordinary setup", new Stack(), Object.keys(BITS).slice(0, 6)],
  ["the setup for host networking", new LanStack(), Object.keys(BITS)],
] as const) {
  describe(`the container with ${name}`, () => {
    before(() => stack.up());
    after(() => stack.destroy());

    /** Fields of /proc/<pid>/status of the first process whose command line matches. */
    async function status(pattern: string): Promise<Record<string, string>> {
      const pid = (await stack.samba("pgrep", "-o", "-f", pattern)).stdout.trim();
      const result = await stack.samba("cat", `/proc/${pid}/status`);
      assert.equal(result.code, 0, result.stderr);
      return Object.fromEntries(result.stdout.split("\n").map((line) => line.split(/:\s*/, 2)));
    }

    it("has no other capabilities, and cannot get new privileges", async () => {
      const mask = capabilities.reduce((sum, name) => sum + 2 ** (BITS[name] ?? Number.NaN), 0);
      for (const pattern of ["^smbd --foreground", "^s6-ipcserverd .*smbctl-access"]) {
        const root = await status(pattern);
        assert.equal(Number.parseInt(root.CapBnd ?? "", 16), mask, pattern);
        assert.equal(root.NoNewPrivs, "1", pattern);
      }
    });

    it("runs the web UI without any capability", async () => {
      const webui = await status("^node /app/src/server.ts");
      assert.match(webui.Uid ?? "", /^64000\t64000\t64000\t64000$/);
      assert.equal(Number.parseInt(webui.CapEff ?? "", 16), 0);
      assert.equal(Number.parseInt(webui.CapPrm ?? "", 16), 0);
      assert.equal(webui.NoNewPrivs, "1");
    });
  });
}
