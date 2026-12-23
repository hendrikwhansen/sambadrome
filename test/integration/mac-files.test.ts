import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { emptyConfig } from "../../src/config/schema.ts";
import { renderSmbConf } from "../../src/samba/smb-conf.ts";
import { Stack } from "./harness.ts";

const stack = new Stack();
const login = "alice%secret123";
const files = ["photo.jpg", "._photo.jpg", "notes.txt", "._notes.txt"];
const fork = Buffer.from("made-up resource fork\n");

/** A "._" file as a Mac makes it (AppleDouble), with Finder info and a resource fork. */
function appleDouble(resourceFork: Buffer): Buffer {
  const header = Buffer.alloc(50);
  header.writeUInt32BE(0x00051607, 0);
  header.writeUInt32BE(0x00020000, 4);
  header.write("Mac OS X        ", 8, "latin1");
  header.writeUInt16BE(2, 24);
  // Two entries (ID, offset, length): 9 is the Finder info and 2 the resource fork.
  [9, 50, 32, 2, 82, resourceFork.length].forEach((value, i) => {
    header.writeUInt32BE(value, 26 + 4 * i);
  });
  const finderInfo = Buffer.alloc(32);
  finderInfo.write("JPEGprvw", "latin1");
  return Buffer.concat([header, finderInfo, resourceFork]);
}

/** Runs a shell script in the client container and returns what it prints. */
async function sh(script: string): Promise<string> {
  const result = await stack.client("sh", "-ec", script);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

async function smb(command: string): Promise<string> {
  const result = await stack.smb("Docs", login, command);
  assert.equal(result.code, 0, `${command}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}

/** The SHA-256 sums of the four files in a folder of the client container. */
const sums = (folder: string): Promise<string> =>
  sh(`cd ${folder} && sha256sum ${files.join(" ")}`);

before(async () => {
  await stack.up();
  const user = await stack.smbctl("secret123\n", "user-add", "alice");
  assert.equal(user.code, 0, user.stderr);
  const folder = await stack.smbctl("", "share-mkdir", "shares", "docs");
  assert.equal(folder.code, 0, folder.stderr);
  const photo = appleDouble(fork).toString("base64");
  await sh(`cd /shares/docs
printf 'made-up photo\\n' > photo.jpg
echo ${photo} | base64 -d > ._photo.jpg
printf 'some notes\\n' > notes.txt
printf 'abc\\n' > ._notes.txt
chown 1234:100 ${files.join(" ")}
chmod 664 ${files.join(" ")}`);
  const config = {
    ...emptyConfig(),
    shares: [
      {
        name: "Docs",
        path: "docs",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [{ user: "alice", level: "rw" as const }],
      },
    ],
  };
  const applied = await stack.smbctl(renderSmbConf(config), "apply");
  assert.equal(applied.code, 0, applied.stderr);
});
after(() => stack.destroy());

describe("the settings for Macs", () => {
  it("testparm gives no warning about the settings for Macs", async () => {
    const result = await stack.samba("testparm", "-s");
    assert.equal(result.code, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /fruit/i);
    assert.doesNotMatch(result.stderr, /warning/i);
  });

  it("files that were there before are listed, readable and unchanged", async () => {
    const before = await sums("/shares/docs");
    const list = await smb("ls");
    for (const file of files) {
      assert.ok(
        list.split("\n").some((line) => line.trim().split(/\s+/)[0] === file),
        `${file} is not listed:\n${list}`,
      );
    }
    await sh("mkdir -p /tmp/got");
    await smb(files.map((file) => `get ${file} /tmp/got/${file}`).join("; "));
    assert.equal(await sums("/tmp/got"), before);
    assert.equal(await sums("/shares/docs"), before);
  });

  it("a client can create, change and delete a file whose name starts with ._", async () => {
    for (const text of ["first", "second, and longer"]) {
      await sh(`echo '${text}' > /tmp/new`);
      await smb("put /tmp/new ._new.txt");
      await smb("get ._new.txt /tmp/new.got");
      assert.equal(await sh("cat /tmp/new.got"), `${text}\n`);
    }
    await smb("del ._new.txt");
    await sh("test ! -e /shares/docs/._new.txt");
  });

  it("the resource fork in a ._ file is offered with its file", async () => {
    await smb("get photo.jpg:AFP_Resource /tmp/fork");
    assert.equal(await sh("base64 /tmp/fork"), `${fork.toString("base64")}\n`);
  });

  it("a client can store extra information with a file", async () => {
    const size = await sh("stat -c %s /shares/docs/notes.txt");
    await smb("put /etc/hostname notes.txt:Zone.Identifier");
    await smb("get notes.txt:Zone.Identifier /tmp/zone");
    assert.equal(await sh("cat /tmp/zone"), await sh("cat /etc/hostname"));
    assert.equal(await sh("stat -c %s /shares/docs/notes.txt"), size);
  });
});
