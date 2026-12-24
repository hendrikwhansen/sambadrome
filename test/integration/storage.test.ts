import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { Browser, docker, Stack, startWithMounts } from "./harness.ts";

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

const ADMIN_PASSWORD = "admin first pw+1";

/** Sets the password of the web UI, with the token from the log. */
async function setUpAdmin(stack: Stack): Promise<void> {
  const [, token = ""] = /setup token: ([0-9a-f]{32})/.exec(await stack.logs()) ?? [];
  const browser = new Browser(stack);
  await browser.get("/setup");
  const done = await browser.post("/setup", {
    token,
    password: ADMIN_PASSWORD,
    repeat: ADMIN_PASSWORD,
  });
  assert.equal(done.status, 303, "setup");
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
    await setUpAdmin(stack);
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

  /** The dashboard as the administrator reads it. */
  const dashboard = async (): Promise<string> => {
    const browser = new Browser(stack);
    await browser.get("/login");
    const login = await browser.post("/login", { password: ADMIN_PASSWORD });
    assert.equal(login.status, 303, login.body);
    const page = await browser.get("/");
    assert.equal(page.status, 200, page.body);
    return page.body
      .replace(/<[^>]*>/g, " ")
      .replaceAll("&#39;", "'")
      .replace(/\s+/g, " ");
  };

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
    assert.match(
      await dashboard(),
      /The storage 'media' is gone: nothing is mounted at \/storage\/media\. These shares cannot be used until it is back: C\./,
    );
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
    assert.match(await dashboard(), /Nothing is mounted at \/shares or below \/storage, /);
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

describe("storages on the command line", () => {
  const stack = new Stack("compose.storage.yaml");
  before(async () => {
    await stack.up();
    await addAlice(stack);
  });
  after(() => stack.destroy());

  const cli = (...args: string[]) => stack.samba("sambadrome", ...args);

  async function mustCli(...args: string[]) {
    const result = await cli(...args);
    assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
    return result;
  }

  async function fails(args: string[], reason: RegExp): Promise<void> {
    const before = await readConfig(stack);
    const result = await cli(...args);
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(await readConfig(stack), before);
  }

  const storageOfShare = async (name: string): Promise<string | undefined> =>
    JSON.parse(await readConfig(stack)).shares.find(
      (share: { name: string }) => share.name === name,
    )?.storage;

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

  const exists = async (path: string): Promise<boolean> =>
    (await stack.client("test", "-e", path)).code === 0;

  it("must be named for a new share", async () => {
    await fails(["share", "add", "New"], /several storages.*: shares, files, media/);
    await fails(["share", "add", "New", "--storage", "nothing"], /no such storage/);
    await mustCli("share", "add", "New", "--storage", "MEDIA");
    assert.equal(await storageOfShare("New"), "media");
    assert.ok(await exists("/storage/media/New"));
    assert.ok(!(await exists("/shares/New")));
  });

  it("keep the same folder name apart, also when the files of one are deleted", async () => {
    for (const storage of ["files", "media"]) {
      const name = `In-${storage}`;
      await mustCli("share", "add", name, "--storage", storage, "--path", "same");
      await mustCli("access", "grant", name, "alice", "rw");
    }
    const put = await stack.smb("In-files", LOGIN, "put /etc/hostname one.txt");
    assert.equal(put.code, 0, put.stdout);
    const other = await stack.smb("In-media", LOGIN, "ls");
    assert.equal(other.code, 0, other.stdout);
    assert.doesNotMatch(other.stdout, /one\.txt/);
    const kept = await stack.smb("In-media", LOGIN, "put /etc/hostname two.txt");
    assert.equal(kept.code, 0, kept.stdout);
    await mustCli("share", "del", "In-files", "--delete-files");
    assert.ok(!(await exists("/storage/files/same")));
    assert.ok(await exists("/storage/media/same/two.txt"));
  });

  it("can hold a Time Machine share outside /shares", async () => {
    await mustCli("share", "add", "Mac", "--storage", "media", "--time-machine", "1");
    await mustCli("access", "grant", "Mac", "alice", "rw");
    const listed = await stack.smb("Mac", LOGIN, "ls");
    assert.equal(listed.code, 0, listed.stdout);
    // 1 GB in blocks of 1024 bytes.
    assert.match(listed.stdout, /\b976562 blocks of size 1024\./);
    const put = await stack.smb("Mac", LOGIN, "put /etc/hostname a.txt");
    assert.equal(put.code, 0, put.stdout);
    assert.ok(await exists("/storage/media/Mac/a.txt"));
  });

  it("are listed, also when one is not mounted", async () => {
    const all = (await mustCli("storage", "list")).stdout;
    for (const [name, folder, shares] of [
      ["shares", "/shares", 0],
      ["files", "/storage/files", 0],
      ["media", "/storage/media", 3],
    ]) {
      assert.match(all, new RegExp(`${name} +${folder} +[\\d.]+ [KMGT]?B +${shares} +available`));
    }
    await move("media");
    const gone = await mustCli("storage", "list");
    assert.match(gone.stdout, /media +\/storage\/media +- +3 +not mounted/);
    assert.match(gone.stderr, /warning: the storage 'media' is gone/);
    assert.match((await mustCli("share", "list")).stdout, /New +media \(not mounted\) +New /);
    assert.match((await mustCli("status")).stderr, /warning: the storage 'media' is gone/);
  });

  it("need not be named when only one is mounted", async () => {
    await move("shares", "media");
    await mustCli("share", "add", "Only");
    assert.equal(await storageOfShare("Only"), "files");
    assert.ok(await exists("/storage/files/Only"));
  });

  it("refuse a new share when none is mounted", async () => {
    await move("shares", "files", "media");
    await fails(["share", "add", "None"], /nothing is mounted at \/shares or below \/storage/);
  });
});

describe("a disk that is not mounted on the host", () => {
  const stack = new Stack("compose.storage.yaml");
  before(async () => {
    await stack.up();
    await addAlice(stack);
  });
  after(() => stack.destroy());

  const cli = (...args: string[]) => stack.samba("sambadrome", ...args);

  async function mustCli(...args: string[]) {
    const result = await cli(...args);
    assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
    return result;
  }

  async function asRoot(script: string): Promise<void> {
    const result = await stack.samba("sh", "-ec", script);
    assert.equal(result.code, 0, `${script}: ${result.stderr}`);
  }

  const WARNING =
    /warning: the disk of the storage 'media' \(\/storage\/media\) is probably not mounted on the host, because the folders of all its shares are missing: C\. /;

  it("is found at the start, and said in one warning", async () => {
    await mustCli("share", "add", "A", "--storage", "shares");
    await mustCli("share", "add", "C", "--storage", "media");
    // As if the disk was not there: the storage is mounted, and nothing is in it.
    await asRoot("rmdir /storage/media/C");
    await stack.restart();
    const log = await stack.logs();
    const warnings = log.split("\n").filter((line) => line.includes("sambadrome: warning: "));
    assert.equal(warnings.length, 1, log);
    assert.match(warnings[0] ?? "", WARNING);
  });

  it("gets no new shares, while other storages do", async () => {
    const refused = await cli("share", "add", "New", "--storage", "media");
    assert.equal(refused.code, 1, refused.stdout);
    assert.match(refused.stderr, /probably not mounted on the host/);
    await asRoot("test ! -e /storage/media/New");
    await mustCli("share", "add", "New", "--storage", "files");
    await asRoot("test -d /storage/files/New");
  });

  it("is shown by status, share list and storage list", async () => {
    assert.match((await mustCli("status")).stderr, WARNING);
    assert.match((await mustCli("share", "list")).stdout, /\nC +media \(disk not mounted\?\) +C /);
    const storages = (await mustCli("storage", "list")).stdout;
    assert.match(storages, /media +\/storage\/media +- +1 +disk not mounted\?/);
  });

  it("gets new shares again when a folder is back, without a restart", async () => {
    await asRoot("mkdir /storage/media/C; chown 1234:100 /storage/media/C");
    await mustCli("share", "add", "Other", "--storage", "media");
    await asRoot("test -d /storage/media/Other");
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

describe("a new share in the web UI, with several storages", () => {
  const stack = new Stack("compose.storage.yaml");
  before(async () => {
    await stack.up();
    await addAlice(stack);
  });
  after(() => stack.destroy());

  it("is made in the chosen storage, and can be used", async () => {
    await setUpAdmin(stack);
    const browser = new Browser(stack);
    await browser.get("/login");
    await browser.post("/login", { password: ADMIN_PASSWORD });

    const form = await browser.get("/shares/_new");
    assert.match(form.body, /id="in-files" name="storage" value="files" required/);
    const refused = await browser.post("/shares", { name: "Web" });
    assert.equal(refused.status, 422, refused.body);
    const created = await browser.post("/shares", { name: "Web", storage: "files" });
    assert.equal(created.status, 303, created.body);

    const granted = await stack.samba("sambadrome", "access", "grant", "Web", "alice", "rw");
    assert.equal(granted.code, 0, granted.stderr);
    const put = await stack.smb("Web", LOGIN, "put /etc/hostname a.txt");
    assert.equal(put.code, 0, put.stdout);
    assert.equal((await stack.client("test", "-e", "/storage/files/Web/a.txt")).code, 0);
  });
});
