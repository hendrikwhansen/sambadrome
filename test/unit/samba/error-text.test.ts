import assert from "node:assert/strict";
import { test } from "node:test";
import { plainError } from "../../../src/samba/error-text.ts";

const NOT_REACHED =
  "the part of Sambadrome that runs as root (smbctl) did not answer. Restart the container. If that does not help, use the image as it is published";

test("rule 1: the service smbctl does not answer or refuses", () => {
  for (const text of [
    "s6-ipcclient: fatal: unable to connect to /run/sambadrome-smbctl/socket: Connection refused",
    "s6-ipcclient: fatal: unable to connect to /run/sambadrome-smbctl/socket: Permission denied",
    "s6-sudoc: fatal: unable to connect to the s6-sudod server - check that you have appropriate permissions",
    "s6-sudoc: fatal: unable to start privileged program: server answered: : No such file or directory",
  ]) {
    assert.equal(plainError(text), NOT_REACHED, text);
  }
});

test("rule 2: s6-sudo is missing", () => {
  assert.equal(plainError("smbctl failed (ENOENT)"), NOT_REACHED);
});

test("rule 3: testparm refused smb.conf", () => {
  assert.match(
    plainError("testparm rejected smb.conf: bad line") ?? "",
    /^Samba's configuration check \(testparm\) refused the new smb\.conf, so the old one is still in force\. This is most likely a bug in Sambadrome\. Please report it with the details$/,
  );
});

test("rule 4: smbctl refused smb.conf", () => {
  assert.equal(
    plainError("smb.conf was refused: line 3: not allowed"),
    "Sambadrome's own check refused the new smb.conf, so the old one is still in force. This is a bug in Sambadrome. Please report it with the details",
  );
});

test("rule 5: smbd did not reload", () => {
  assert.equal(
    plainError("smbd did not reload its configuration"),
    "Samba (smbd) did not take the new configuration, so the old one was put back. Look in the container's log for errors from smbd, or restart the container",
  );
});

test("rule 6: name taken by another account", () => {
  assert.equal(
    plainError("the name 'root' is taken by another account"),
    "the name 'root' is used by one of the container's own accounts, such as root or daemon, in upper or lower case. Choose another name",
  );
});

test("rule 7: smbpasswd did not accept the user", () => {
  assert.equal(
    plainError("Failed to add entry for user alice.\nSamba did not accept the user 'alice'"),
    "Samba (smbpasswd) did not accept the user 'alice'. Samba's reason is in the details",
  );
});

test("rule 8: smbpasswd did not accept the password", () => {
  assert.equal(
    plainError("Password change failed.\nSamba did not accept the new password for 'alice'"),
    "Samba (smbpasswd) did not accept the new password for 'alice'. Samba's reason is in the details. Try another password",
  );
});

test("rule 9: /shares is missing", () => {
  assert.equal(
    plainError("the folder /shares does not exist"),
    "the folder /shares does not exist in the container. Mount the folder for the shares at /shares in compose.yaml",
  );
});

test("rule 10: a folder could not be created", () => {
  assert.equal(
    plainError("could not create /shares/Media"),
    "the folder /shares/Media could not be created. Check that root in the container can write to the folder mounted at /shares. A network drive may not allow it",
  );
});

test("rule 9: the folder of another storage is missing", () => {
  assert.equal(
    plainError("the folder /storage/media does not exist"),
    "the folder /storage/media does not exist in the container. Mount the folder for the shares at /storage/media in compose.yaml",
  );
});

test("rule 10: a folder in another storage could not be created", () => {
  assert.equal(
    plainError("could not create /storage/media/a/b"),
    "the folder /storage/media/a/b could not be created. Check that root in the container can write to the folder mounted at /storage/media. A network drive may not allow it",
  );
});

test("rule 11: there is no such storage", () => {
  assert.equal(
    plainError("there is no storage 'media'"),
    "there is no storage 'media' in the container. Mount its folder in compose.yaml and run 'docker compose up -d'",
  );
});

test("rule 12: nothing is mounted where the folder would be", () => {
  assert.equal(
    plainError("nothing is mounted at /shares or at the folder /shares/disk 22/x"),
    "the folder /shares/disk 22/x is not on a disk, because only folders below /shares are mounted. Its files would be lost with the container. Choose a folder in one of those that are mounted",
  );
});

test("unknown texts give undefined", () => {
  assert.equal(plainError("'alice' has no Samba password. Set one first"), undefined);
  assert.equal(plainError("something else"), undefined);
  assert.equal(plainError(""), undefined);
});
