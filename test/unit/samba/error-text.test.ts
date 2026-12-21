import assert from "node:assert/strict";
import { test } from "node:test";
import { plainError } from "../../../src/samba/error-text.ts";

const SUDO_REFUSED =
  "sudo refused to run smbctl as root. The rule in /etc/sudoers.d/webui is missing or was changed. Use the image as it is published";

test("rule 1: no-new-privileges wins over the general sudo rule", () => {
  const text =
    'sudo: The "no new privileges" flag is set, which prevents sudo from running as root.';
  assert.equal(
    plainError(text),
    'the web UI may not run smbctl as root, because the container runs with "no-new-privileges". Remove no-new-privileges from security_opt in compose.yaml and create the container again',
  );
});

test("rule 2: other sudo errors", () => {
  assert.equal(plainError("sudo: a password is required"), SUDO_REFUSED);
  assert.equal(plainError("sudo: webui is not allowed to execute '/bin/sh'"), SUDO_REFUSED);
});

test("rule 3: must run as root", () => {
  assert.equal(plainError("must run as root"), SUDO_REFUSED);
});

test("rule 4: sudo is missing", () => {
  assert.equal(
    plainError("smbctl failed (ENOENT)"),
    "sudo or smbctl is missing in the container. Use the image as it is published",
  );
});

test("rule 5: testparm refused smb.conf", () => {
  assert.match(
    plainError("testparm rejected smb.conf: bad line") ?? "",
    /^Samba's configuration check \(testparm\) refused the new smb\.conf, so the old one is still in force\. This is most likely a bug in Sambadrome\. Please report it with the details$/,
  );
});

test("rule 6: smbctl refused smb.conf", () => {
  assert.equal(
    plainError("smb.conf was refused: line 3: not allowed"),
    "Sambadrome's own check refused the new smb.conf, so the old one is still in force. This is a bug in Sambadrome. Please report it with the details",
  );
});

test("rule 7: smbd did not reload", () => {
  assert.equal(
    plainError("smbd did not reload its configuration"),
    "Samba (smbd) did not take the new configuration, so the old one was put back. Look in the container's log for errors from smbd, or restart the container",
  );
});

test("rule 8: name taken by another account", () => {
  assert.equal(
    plainError("the name 'root' is taken by another account"),
    "the name 'root' is used by one of the container's own accounts, such as root or daemon, in upper or lower case. Choose another name",
  );
});

test("rule 9: smbpasswd did not accept the user", () => {
  assert.equal(
    plainError("Failed to add entry for user alice.\nSamba did not accept the user 'alice'"),
    "Samba (smbpasswd) did not accept the user 'alice'. Samba's reason is in the details",
  );
});

test("rule 10: smbpasswd did not accept the password", () => {
  assert.equal(
    plainError("Password change failed.\nSamba did not accept the new password for 'alice'"),
    "Samba (smbpasswd) did not accept the new password for 'alice'. Samba's reason is in the details. Try another password",
  );
});

test("rule 11: /shares is missing", () => {
  assert.equal(
    plainError("the folder /shares does not exist"),
    "the folder /shares does not exist in the container. Mount the folder for the shares at /shares in compose.yaml",
  );
});

test("rule 12: a folder could not be created", () => {
  assert.equal(
    plainError("could not create /shares/Media"),
    "the folder /shares/Media could not be created. Check that root in the container can write to the folder mounted at /shares. A network drive may not allow it",
  );
});

test("unknown texts give undefined", () => {
  assert.equal(plainError("'alice' has no Samba password. Set one first"), undefined);
  assert.equal(plainError("something else"), undefined);
  assert.equal(plainError(""), undefined);
});
