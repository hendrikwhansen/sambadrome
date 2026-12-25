import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { docker, Stack, waitFor } from "./harness.ts";

// Deleting the files of a share. PUID is 1234 and PGID 100 (see compose.delete.yaml).

const stack = new Stack("compose.delete.yaml");

/** Runs a script as root in the container, and fails when it fails. */
async function sh(script: string): Promise<string> {
  const result = await stack.samba("sh", "-ec", script);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

/** Like sh(), as the user that SMB clients write as. */
async function asOwner(script: string): Promise<void> {
  const result = await stack.samba("s6-setuidgid", "shareowner", "sh", "-ec", script);
  assert.equal(result.code, 0, result.stderr);
}

const sambadrome = (...args: string[]) => stack.samba("sambadrome", ...args);

async function addShare(name: string, ...options: string[]): Promise<void> {
  const added = await sambadrome("share", "add", name, ...options);
  assert.equal(added.code, 0, added.stderr);
}

/** Creates a share that alice can write to. */
async function addWritable(name: string, ...options: string[]): Promise<void> {
  await addShare(name, ...options);
  const granted = await sambadrome("access", "grant", name, "alice", "rw");
  assert.equal(granted.code, 0, granted.stderr);
}

const del = (name: string) => sambadrome("share", "del", name, "--delete-files");

const shareNames = async (): Promise<string[]> =>
  JSON.parse(await sh("cat /data/config/config.json")).shares.map(
    (share: { name: string }) => share.name,
  );

/** What happened to the files, from the newest line of the audit log. */
const audited = async (): Promise<string> =>
  JSON.parse(await sh("tail -n 1 /data/config/audit.log")).files;

/** Every file, link and folder with its owner, mode, size and time. */
const snapshot = (folder: string): Promise<string> =>
  sh(`find '${folder}' -exec stat -c '%N %F %u:%g %a %s %Y' {} + | sort`);

const setAside = async (): Promise<string> =>
  (await sh("find /shares -name '.sambadrome-deleting-*'")).trim();

const exists = async (path: string): Promise<boolean> =>
  (await stack.samba("test", "-e", path)).code === 0;

before(async () => {
  await stack.up();
  const added = await stack.sambaInput("secret123\n", "sambadrome", "user", "add", "alice");
  assert.equal(added.code, 0, added.stderr);
});
after(() => stack.destroy());

/** Files with names that are easy to get wrong, and links to places outside the folder. */
const CONTENT = `
  mkdir -p 'sub folder/deeper/deepest' .hidden-folder ./-folder
  for name in plain .hidden ..two-dots ._plain 'with space' "it's" 'say "hi"' -leading -rf \\
      "$(printf 'line\\nbreak')" 'back\\slash' 'star*' '$(touch injected)' 'ø å'; do
    echo content > "./$name"
    echo content > "sub folder/deeper/$name"
  done
  echo content > 'sub folder/deeper/deepest/file'
  ln -s /shares/Keep link-to-folder
  ln -s /shares/Keep/file link-to-file
  ln -s ../../Keep 'sub folder/relative-link'
  ln -s /etc link-to-etc
  ln -s /data/config .link-to-config
  ln -s /nowhere dangling
`;

describe("share del", () => {
  before(async () => {
    await sh("mkdir /shares/Keep; echo keep > /shares/Keep/file; chown -R shareowner /shares/Keep");
  });

  it("without --delete-files keeps everything in the folder", async () => {
    await addWritable("Kept");
    await asOwner(`cd /shares/Kept; ${CONTENT}`);
    const unchanged = await snapshot("/shares/Kept");
    const deleted = await sambadrome("share", "del", "Kept");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.equal(deleted.stdout.trim(), "Share 'Kept' was deleted. Its files are kept.");
    assert.equal(await snapshot("/shares/Kept"), unchanged);
    assert.equal(await audited(), "kept");
  });

  it("--delete-files removes the folder, and nothing outside it", async () => {
    await addWritable("Files", "--path", "deep/Files folder");
    await asOwner(`cd '/shares/deep/Files folder'; ${CONTENT}`);
    const written = await stack.smb("Files", "alice%secret123", "put /etc/hostname by-smb.txt");
    assert.equal(written.code, 0, written.stderr);
    const outside = async () =>
      `${await snapshot("/shares/Keep")}${await snapshot("/data/config/config.json")}`;
    const keep = await snapshot("/shares/Keep");
    const etc = await sh("ls -A /etc; cat /etc/passwd");
    assert.match(await outside(), /Keep\/file/);

    const deleted = await del("Files");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.equal(deleted.stdout.trim(), "Share 'Files' was deleted, and so were its files.");
    assert.equal(deleted.stderr, "");
    assert.equal(await exists("/shares/deep/Files folder"), false);
    assert.equal(await sh("ls -A /shares/deep"), "");
    assert.equal(await setAside(), "");
    assert.equal(await snapshot("/shares/Keep"), keep);
    assert.equal(await sh("ls -A /etc; cat /etc/passwd"), etc);
    assert.ok(await exists("/data/config/config.json"));
    assert.equal(await audited(), "deleted");
  });

  it("--delete-files removes a Time Machine backup", async () => {
    await addWritable("Mac", "--time-machine", "1");
    await asOwner(`
      cd /shares/Mac
      mkdir -p 'My Mac.sparsebundle/bands' 'My Mac.sparsebundle/mapped'
      cd 'My Mac.sparsebundle'
      printf '<key>band-size</key>\\n<integer>8388608</integer>\\n' > Info.plist
      cp Info.plist Info.bckup
      touch token lock com.apple.TimeMachine.MachineID.plist
      i=0; while [ $i -lt 500 ]; do echo band > "bands/$i"; i=$((i + 1)); done
      touch ../.com.apple.timemachine.supported '../._My Mac.sparsebundle'
    `);
    const deleted = await del("Mac");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.equal(await exists("/shares/Mac"), false);
    assert.equal(await setAside(), "");
  });

  it("--delete-files of a share whose folder is gone succeeds", async () => {
    // Without another folder, the disk of the storage would seem not to be mounted.
    await addShare("Stays");
    await addShare("Gone");
    await sh("rmdir /shares/Gone");
    const deleted = await del("Gone");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.match(deleted.stdout, /and so were its files/);
    const stays = await del("Stays");
    assert.equal(stays.code, 0, stays.stderr);
  });

  it("--delete-files is refused when no share folder of the storage is there", async () => {
    assert.deepEqual(await shareNames(), []);
    await addShare("Gone");
    await sh("rmdir /shares/Gone");
    const refused = await del("Gone");
    assert.notEqual(refused.code, 0);
    assert.match(refused.stderr, /probably not mounted on the host/);
    assert.deepEqual(await shareNames(), ["Gone"]);
    const deleted = await sambadrome("share", "del", "Gone");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.deepEqual(await shareNames(), []);
  });

  it("deletes while a client has a file open", async () => {
    await addWritable("Busy");
    // smbclient reads from a pipe that stays open, so the file in the share stays open too.
    const upload = stack.client(
      "sh",
      "-c",
      "mkfifo /tmp/pipe; (head -c 4000000 /dev/zero; sleep 15) > /tmp/pipe & " +
        "smbclient //samba/Busy -U alice%secret123 -c 'put /tmp/pipe big'",
    );
    await waitFor("the file to be open", async () =>
      (await sh("smbstatus -L")).includes("/shares/Busy"),
    );
    const deleted = await del("Busy");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.equal(deleted.stderr, "");
    assert.equal(await exists("/shares/Busy"), false);
    assert.equal(await setAside(), "");
    await upload;
    assert.equal(await exists("/shares/Busy"), false);
  });

  it("leaves what belongs to another account, and says where it is", async () => {
    await addShare("Mixed");
    await asOwner("cd /shares/Mixed; mkdir mine; echo x > mine/file; echo x > file");
    await sh(`
      cd /shares/Mixed
      mkdir -m 755 mine/theirs
      echo x > mine/theirs/file
      chown -R 5000:5000 mine/theirs
    `);
    const deleted = await del("Mixed");
    assert.equal(deleted.code, 0, deleted.stderr);
    assert.equal(deleted.stdout.trim(), "Share 'Mixed' was deleted, but not all of its files.");
    const left = await setAside();
    assert.match(left, /^\/shares\/\.sambadrome-deleting-[A-Za-z0-9]{6}$/);
    assert.ok(deleted.stderr.includes(`What is left is in ${left},`), deleted.stderr);
    assert.match(deleted.stderr, /belong to another account/);
    // As root, everything would have been deleted: the content is deleted as shareowner.
    const rest = await sh(`cd '${left}'; find . | sort`);
    assert.equal(rest, ".\n./mine\n./mine/theirs\n./mine/theirs/file\n");
    assert.equal(await exists("/shares/Mixed"), false);
    assert.equal(await audited(), "partly");
    await sh(`rm -rf '${left}'`);
  });

  it("does not hold the lock while it deletes, and a new share starts empty", async () => {
    await addShare("Again");
    await asOwner("echo old > /shares/Again/old");
    // A slow find, earlier in smbctl's PATH, that notes who runs it. The call takes longer than
    // the 2 seconds that s6-sudod waits for its client.
    await sh(`
      printf '#!/bin/sh\\nid -u > /tmp/find-user\\nsleep 15\\nexec /usr/bin/find "$@"\\n' \\
        > /usr/sbin/find
      chmod 755 /usr/sbin/find
    `);
    try {
      let done = false;
      const deleting = del("Again").then((result) => {
        done = true;
        return result;
      });
      await waitFor("the deletion to start", () => exists("/tmp/find-user"));
      // The line is there already, should the command be interrupted now.
      assert.equal(await audited(), "deleting");
      await addShare("Again");
      assert.equal(await sh("ls -A /shares/Again"), "");
      await asOwner("echo new > /shares/Again/new");
      assert.equal(done, false, "the deletion should still run");
      const deleted = await deleting;
      assert.equal(deleted.code, 0, deleted.stderr);
      assert.match(deleted.stdout, /and so were its files/);
      assert.equal((await sh("cat /tmp/find-user")).trim(), "1234");
      assert.equal(await sh("ls -A /shares/Again"), "new\n");
      assert.equal(await setAside(), "");
    } finally {
      await sh("rm -f /usr/sbin/find /tmp/find-user");
    }
  });

  /** The deletion is refused with this text, and neither the share nor a file is touched. */
  async function refused(name: string, message: RegExp, folder: string): Promise<void> {
    const shares = await shareNames();
    const unchanged = await snapshot(folder);
    const deleted = await del(name);
    assert.equal(deleted.code, 1, deleted.stdout);
    assert.match(deleted.stderr, message);
    assert.deepEqual(await shareNames(), shares);
    assert.equal(await snapshot(folder), unchanged);
  }

  it("refuses overlapping shares, and several spaces in a row", async () => {
    await addShare("Outer", "--path", "over");
    await addShare("Inner", "--path", "over/inside");
    await addShare("Twin", "--path", "over/inside");
    await asOwner("echo x > /shares/over/inside/file");
    await refused("Outer", /the share 'Inner' uses \/shares\/over\/inside/, "/shares/over");
    await refused("Inner", /the share 'Outer' uses \/shares\/over/, "/shares/over");
    await addShare("Spaces", "--path", "my  files");
    await asOwner("echo x > '/shares/my  files/file'");
    await refused("Spaces", /several spaces in a row/, "/shares/my  files");
  });

  it("refuses a mount point, and a folder with one below it", async () => {
    await addShare("Mounted");
    await addShare("Holder");
    for (const folder of ["Mounted", "Holder/in side"]) {
      await sh(`echo precious > '/shares/${folder}/file'; chown -R shareowner '/shares/${folder}'`);
    }
    await refused("Mounted", /is a mount point, or has one below it/, "/shares/Mounted");
    await refused("Holder", /is a mount point, or has one below it/, "/shares/Holder");
  });

  it("refuses a folder that has become a link", async () => {
    await addShare("Linked");
    await sh("rmdir /shares/Linked; ln -s /shares/Keep /shares/Linked");
    await refused("Linked", /a link or not a folder/, "/shares/Keep");
    await sh("rm /shares/Linked");
  });
});

describe("smbctl share-setaside and share-purge", () => {
  const PREFIX = ".sambadrome-deleting-";
  const call = (command: string, folder: string) => stack.smbctl("", command, "shares", folder);

  before(async () => {
    // Only root can create folders directly in /shares.
    await sh(`
      cd /shares
      mkdir -p used/below above/used 'two  spaces' ${PREFIX}abc123 ${PREFIX}used12 free/sub
      mkdir ${PREFIX}abc12 ${PREFIX}abc1234 '${PREFIX}ab c12'
      touch used/file above/used/file free/sub/file afile ${PREFIX}abc123/file
      ln -s /shares/Keep alink
      ln -s /shares/Keep ${PREFIX}link12
      chown -R -h shareowner used above 'two  spaces' free ${PREFIX}*
    `);
    await addShare("Used", "--path", "used");
    await addShare("Below", "--path", "above/used");
    await addShare("Prefixed", "--path", `${PREFIX}used12`);
  });

  const both: Array<[string, string]> = [
    ["empty", ""],
    ["..", ".."],
    ["a path with ..", `free/../${PREFIX}abc123`],
    ["an absolute path", `/shares/${PREFIX}abc123`],
    ["a trailing slash", `${PREFIX}abc123/`],
    ["a line break", `a\n${PREFIX}abc123`],
  ];
  const refusedCalls: Array<[string, string, string]> = [
    ...["share-setaside", "share-purge"].flatMap((command) =>
      both.map(([what, folder]): [string, string, string] => [command, what, folder]),
    ),
    ["share-setaside", "a folder that a share uses", "used"],
    ["share-setaside", "a folder inside one that a share uses", "used/below"],
    ["share-setaside", "a folder above one that a share uses", "above"],
    ["share-setaside", "several spaces in a row", "two  spaces"],
    ["share-setaside", "a link", "alink"],
    ["share-setaside", "a path through a link", "alink/file"],
    ["share-setaside", "a file", "afile"],
    ["share-setaside", "a mount point", "Mounted"],
    ["share-setaside", "a folder with a mount point below it", "Holder"],
    ["share-purge", "a folder without the prefix", "free"],
    ["share-purge", "a path whose last part has no prefix", `${PREFIX}abc123/file`],
    ["share-purge", "too few characters after the prefix", `${PREFIX}abc12`],
    ["share-purge", "too many characters after the prefix", `${PREFIX}abc1234`],
    ["share-purge", "other characters after the prefix", `${PREFIX}ab c12`],
    ["share-purge", "a link with the prefix", `${PREFIX}link12`],
    ["share-purge", "a folder that a share uses", `${PREFIX}used12`],
  ];

  it("refuse, and change nothing", async () => {
    // Without the times of /shares itself, which other calls do not change either.
    const unchanged = await snapshot("/shares");
    for (const [command, what, folder] of refusedCalls) {
      const result = await call(command, folder);
      assert.equal(result.code, 2, `${command} ${what}: ${result.stderr}`);
      assert.equal(result.stdout, "", `${command} ${what}`);
      assert.equal(await snapshot("/shares"), unchanged, `${command} ${what}`);
    }
  });

  it("do nothing for a folder that does not exist", async () => {
    for (const [command, folder] of [
      ["share-setaside", "nothing"],
      ["share-setaside", "nothing/below"],
      ["share-purge", `${PREFIX}none12`],
    ] as const) {
      const result = await call(command, folder);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, "");
    }
  });

  it("set aside in the same parent folder, and then delete", async () => {
    const moved = await call("share-setaside", "free/sub");
    assert.equal(moved.code, 0, moved.stderr);
    const path = moved.stdout.trim();
    assert.match(path, /^free\/\.sambadrome-deleting-[A-Za-z0-9]{6}$/);
    assert.ok(await exists(`/shares/${path}/file`));
    await sleep(100);
    const purged = await call("share-purge", path);
    assert.equal(purged.code, 0, purged.stderr);
    assert.equal(await sh("ls -A /shares/free"), "");
  });
});

// overlayfs refuses to rename a folder of its lower layer, as one across devices, when redirect_dir
// is off. Kernels differ in the default, so the test makes an overlay with options of its own.
describe("a folder that the file system refuses to rename", () => {
  const image = process.env.SAMBADROME_IMAGE ?? "sambadrome:dev";
  const name = `sambadrome-test-overlay-${randomUUID().slice(0, 8)}`;
  const volume = (part: string) => `${name}-${part}`;
  // The overlay comes first: it is removed before the folders that it is made of.
  const parts = ["shares", "lower", "upper", "work", "config"];
  const config = {
    version: 1,
    revision: 1,
    shares: [
      {
        name: "Lower",
        path: "lower",
        comment: "",
        browseable: true,
        readOnly: false,
        access: [],
      },
    ],
    users: [],
  };
  const inContainer = (...args: string[]) => docker(["exec", name, ...args]);

  async function run(...args: string[]): Promise<string> {
    const result = await docker(args);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.trim();
  }

  before(async () => {
    for (const part of parts.slice(1)) await run("volume", "create", volume(part));
    // The share's folder and its files are in the lower layer, and belong to shareowner: it could
    // delete them if the folder were renamed.
    const script = `mkdir -p /lower/lower/below
echo content >/lower/lower/below/file
chown -R 1234:100 /lower/lower
printf '%s' "$1" >/config/config.json`;
    const filled = ["--rm", "--network", "none", "--entrypoint", "sh"];
    filled.push("-v", `${volume("lower")}:/lower`, "-v", `${volume("config")}:/config`, image);
    await run("run", ...filled, "-ec", script, "sh", JSON.stringify(config));

    const folders: string[] = [];
    for (const part of ["lower", "upper", "work"]) {
      const folder = await run("volume", "inspect", "-f", "{{.Mountpoint}}", volume(part));
      folders.push(`${part}dir=${folder}`);
    }
    const overlay = ["--driver", "local", "--opt", "type=overlay", "--opt", "device=overlay"];
    overlay.push("--opt", `o=${folders.join(",")},redirect_dir=off`);
    await run("volume", "create", ...overlay, volume("shares"));

    const options = ["-d", "--name", name, "--network", "none", "--cap-drop", "ALL"];
    for (const cap of ["CHOWN", "DAC_OVERRIDE", "FOWNER", "KILL", "SETGID", "SETUID"]) {
      options.push("--cap-add", cap);
    }
    options.push("--security-opt", "no-new-privileges:true", "-e", "PUID=1234", "-e", "PGID=100");
    options.push("-v", `${volume("shares")}:/shares`, "-v", `${volume("config")}:/data/config`);
    await run("run", ...options, image);
    await waitFor("smbd", async () => (await inContainer("smbcontrol", "smbd", "ping")).code === 0);
  });

  after(async () => {
    await docker(["rm", "-f", "-v", name]);
    for (const part of parts) await docker(["volume", "rm", "-f", volume(part)]);
  });

  it("is left as it is, and the files are kept", async () => {
    const result = await inContainer("sambadrome", "share", "del", "Lower", "--delete-files");
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Share 'Lower' was deleted\. Its files are kept\./);
    assert.match(result.stderr, /the files in \/shares\/lower were kept: .*Cross-device link/s);
    const file = "/shares/lower/below/file";
    const kept = await inContainer("sh", "-ec", `stat -c %u:%g ${file}; cat ${file}`);
    assert.equal(kept.stdout, "1234:100\ncontent\n", kept.stderr);
    assert.equal((await inContainer("ls", "-A", "/shares")).stdout, "lower\n");
    const line = await inContainer("tail", "-n", "1", "/data/config/audit.log");
    assert.equal(JSON.parse(line.stdout).files, "kept");
  });
});
