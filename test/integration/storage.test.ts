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

/** Each share's name, its `storage` as in config.json, and its folder in the container. */
const SHARES = [
  { name: "A", folder: "/shares/films" },
  { name: "B", storage: "files", folder: "/storage/files/films" },
  { name: "C", storage: "media", folder: "/storage/media/films" },
];

const LOGIN = "alice%secret123";

async function writeConfig(stack: Stack, text: string): Promise<void> {
  const written = await stack.sambaInput(text, "sh", "-c", "cat > /data/config/config.json");
  assert.equal(written.code, 0, written.stderr);
}

async function readConfig(stack: Stack): Promise<string> {
  const read = await stack.samba("cat", "/data/config/config.json");
  assert.equal(read.code, 0, read.stderr);
  return read.stdout;
}

async function addAlice(stack: Stack): Promise<void> {
  const added = await stack.sambaInput("secret123\n", "sambadrome", "user", "add", "alice");
  assert.equal(added.code, 0, added.stderr);
}

describe("shares in several storages", () => {
  const stack = new Stack("compose.storage.yaml");
  before(async () => {
    await stack.up();
    await addAlice(stack);
    const config = JSON.parse(await readConfig(stack));
    config.shares = SHARES.map(({ name, storage }) => ({
      name,
      path: "films",
      ...(storage === undefined ? {} : { storage }),
      comment: "",
      browseable: true,
      readOnly: false,
      access: [{ user: "alice", level: "rw" }],
    }));
    await writeConfig(stack, JSON.stringify(config));
    const folders = SHARES.map((share) => share.folder).join(" ");
    const made = await stack.samba("sh", "-ec", `mkdir ${folders}; chown 1234:100 ${folders}`);
    assert.equal(made.code, 0, made.stderr);
    await stack.restart();
  });
  after(() => stack.destroy());

  const move = async (...storages: string[]): Promise<void> => {
    const at = (name: string, folder: string) =>
      storages.includes(name) ? `/elsewhere/${name}` : folder;
    stack.set({
      TEST_SHARES: at("shares", "/shares"),
      TEST_FILES: at("files", "/storage/files"),
      TEST_MEDIA: at("media", "/storage/media"),
    });
    await stack.up();
  };

  const smbPaths = async (): Promise<string[]> => {
    const conf = await stack.samba("testparm", "-s");
    return [...conf.stdout.matchAll(/^\s*path = (.*)$/gm)].map((match) => match[1] ?? "");
  };

  const shareNames = async (): Promise<string[]> =>
    JSON.parse(await readConfig(stack)).shares.map((share: { name: string }) => share.name);

  /** The files in the three folders, seen from the client container, which keeps all volumes. */
  const files = async (): Promise<string[]> => {
    const found = await stack.client("find", ...SHARES.map((s) => s.folder), "-type", "f");
    assert.equal(found.code, 0, found.stderr);
    return found.stdout.split("\n").filter(Boolean).sort();
  };

  const ALL = SHARES.map((share) => `${share.folder}/${share.name}.txt`);

  it("each get the path of their storage and files of their own", async () => {
    assert.deepEqual(
      await smbPaths(),
      SHARES.map((share) => share.folder),
    );
    for (const { name } of SHARES) {
      const put = await stack.smb(name, LOGIN, `put /etc/hostname ${name}.txt`);
      assert.equal(put.code, 0, put.stdout);
    }
    assert.deepEqual(await files(), ALL);
  });

  it("are left out while their storage is gone, and are kept in config.json", async () => {
    await move("media");
    assert.equal((await stack.smb("A", LOGIN, "ls")).code, 0);
    assert.equal((await stack.smb("B", LOGIN, "ls")).code, 0);
    assert.notEqual((await stack.smb("C", LOGIN, "ls")).code, 0);
    assert.deepEqual(await smbPaths(), ["/shares/films", "/storage/files/films"]);
    const log = await stack.logs();
    assert.match(
      log,
      /warning: the storage 'media' is gone: nothing is mounted at \/storage\/media\. These shares cannot be used until it is back: C\./,
    );
    assert.doesNotMatch(log, /does not exist/);
    const del = await stack.samba("sambadrome", "share", "del", "C", "--delete-files");
    assert.notEqual(del.code, 0);
    assert.match(del.stderr, /nothing is mounted at \/storage\/media/);
    assert.deepEqual(await shareNames(), ["A", "B", "C"]);
  });

  it("do not stop the container when every storage is gone", async () => {
    await move("shares", "files", "media");
    const health = await stack.samba("/usr/local/bin/healthcheck");
    assert.equal(health.code, 0, health.stdout);
    assert.deepEqual(await smbPaths(), []);
    const log = await stack.logs();
    for (const { name, storage = "shares" } of SHARES) {
      assert.match(
        log,
        new RegExp(`storage '${storage}' is gone: .* until it is back: ${name}\\.`),
      );
    }
    assert.deepEqual(await shareNames(), ["A", "B", "C"]);
  });

  it("work again, with their files, when the storage is back", async () => {
    await move();
    for (const { name } of SHARES) {
      const listed = await stack.smb(name, LOGIN, "ls");
      assert.equal(listed.code, 0, listed.stdout);
      assert.match(listed.stdout, new RegExp(`${name}\\.txt`));
    }
    assert.deepEqual(await files(), ALL);
  });
});

describe("a config.json without storage", () => {
  const stack = new Stack();
  before(() => stack.up());
  after(() => stack.destroy());

  it("works, and is not changed by the start", async () => {
    await addAlice(stack);
    const config = JSON.parse(await readConfig(stack));
    config.shares = [
      {
        name: "Data",
        path: "data",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [{ user: "alice", level: "rw" }],
      },
    ];
    // Not as Sambadrome writes it, so that a rewrite would show.
    const text = JSON.stringify(config);
    await writeConfig(stack, text);
    const made = await stack.samba("sh", "-ec", "mkdir /shares/data; chown 1234:100 /shares/data");
    assert.equal(made.code, 0, made.stderr);
    await stack.restart();
    const put = await stack.smb("Data", LOGIN, "put /etc/hostname a.txt");
    assert.equal(put.code, 0, put.stdout);
    assert.equal(await readConfig(stack), text);
  });
});
