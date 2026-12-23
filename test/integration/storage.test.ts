import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { docker, Stack, startWithMounts } from "./harness.ts";

// Finding the storages at startup (see compose.storage.yaml).

const NAMES = "/run/sambadrome-storage/names";

describe("the storages of a running container", () => {
  const stack = new Stack("compose.storage.yaml");
  before(() => stack.up());
  after(() => stack.destroy());

  async function names(): Promise<string> {
    const result = await stack.samba("cat", NAMES);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  }

  it("are written to a file and to the log", async () => {
    assert.equal(await names(), "shares\nfiles\nmedia\n");
    const stat = await stack.samba("stat", "-c", "%U:%G %a", NAMES, "/run/sambadrome-storage");
    assert.equal(stat.stdout, "root:root 644\nroot:root 755\n");
    assert.match(
      await stack.logs(),
      /sambadrome: storage: shares \(\/shares\), files \(\/storage\/files\), media \(\/storage\/media\)/,
    );
  });

  it("cannot be changed by the web process", async () => {
    for (const script of [
      `echo other >>${NAMES}`,
      `rm -f ${NAMES}`,
      "mv /run/sambadrome-storage /run/sambadrome-other",
    ]) {
      const result = await stack.compose([
        "exec",
        "-T",
        "-u",
        "webui",
        "samba",
        "sh",
        "-c",
        script,
      ]);
      assert.notEqual(result.code, 0, script);
    }
    assert.equal(await names(), "shares\nfiles\nmedia\n");
  });

  it("is only shares with only /shares mounted, without a line in the log", async () => {
    stack.set({ TEST_FILES: "/elsewhere/files", TEST_MEDIA: "/elsewhere/media" });
    await stack.up();
    assert.equal(await names(), "shares\n");
    assert.doesNotMatch(await stack.logs(), /storage/);
  });

  it("are none when nothing is mounted, and the container still starts", async () => {
    stack.set({
      TEST_SHARES: "/elsewhere/shares",
      TEST_FILES: "/elsewhere/files",
      TEST_MEDIA: "/elsewhere/media",
    });
    await stack.up();
    assert.equal(await names(), "");
    assert.notEqual((await stack.samba("test", "-e", "/shares")).code, 0);
    assert.match(await stack.logs(), /nothing is mounted at \/shares or below \/storage/);
    const health = await stack.samba("/usr/local/bin/healthcheck");
    assert.equal(health.code, 0, health.stdout);
  });
});

describe("storages that cannot be used", () => {
  const volume = `sambadrome-test-${randomUUID()}`;
  before(async () => {
    const args = ["run", "--rm", "-v", `${volume}:/v`, "alpine:3.25", "mkdir", "/v/media"];
    const made = await docker(args);
    assert.equal(made.code, 0, made.stderr);
  });
  after(() => docker(["volume", "rm", volume]));

  const tmpfs = (folder: string) => `type=tmpfs,dst=${folder}`;
  const whole = (folder: string) => `type=volume,src=${volume},dst=${folder}`;

  async function stops(mounts: string[], ...folders: string[]): Promise<void> {
    const result = await startWithMounts(mounts);
    const log = result.stdout + result.stderr;
    assert.notEqual(result.code, 0, log);
    const error = log.split("\n").find((line) => line.startsWith("sambadrome: error: "));
    assert.ok(error, log);
    for (const folder of folders) assert.ok(error.includes(folder), error);
  }

  it("stops for a name that cannot be used", async () => {
    await stops([tmpfs("/storage/bad.name")], "/storage/bad.name");
    await stops([tmpfs("/storage/Shares")], "/storage/Shares");
    await stops([tmpfs("/storage/a"), tmpfs("/storage/A")], "/storage/a", "/storage/A");
  });

  it("stops for the same folder in two storages", async () => {
    await stops([whole("/storage/a"), whole("/storage/b")], "/storage/a", "/storage/b");
  });

  it("stops for a storage that is inside another one", async () => {
    const inside = `${whole("/storage/b")},volume-subpath=media`;
    await stops([whole("/storage/a"), inside], "/storage/a", "/storage/b");
  });
});
