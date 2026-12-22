/*
 * The one place where the texts of smbctl, s6-sudo, testparm and smbpasswd are turned into plain
 * messages, so that the web UI and the CLI say the same. Texts that no rule knows are shown as they
 * are. A message is written so that sentence() can end it: lower-case start, no final full stop.
 */

const NOT_REACHED =
  "the part of Sambadrome that runs as root (smbctl) did not answer. Restart the container. If that does not help, use the image as it is published";

const RULES: readonly (readonly [RegExp, (match: RegExpExecArray) => string])[] = [
  // From the programs that connect to the s6 service smbctl.
  [/^s6-(sudo|sudoc|ipcclient): /m, () => NOT_REACHED],
  [/^smbctl failed \(ENOENT\)$/m, () => NOT_REACHED],
  [
    /^testparm rejected smb\.conf: /m,
    () =>
      "Samba's configuration check (testparm) refused the new smb.conf, so the old one is still in force. This is most likely a bug in Sambadrome. Please report it with the details",
  ],
  [
    /^smb\.conf was refused: /m,
    () =>
      "Sambadrome's own check refused the new smb.conf, so the old one is still in force. This is a bug in Sambadrome. Please report it with the details",
  ],
  [
    /^smbd did not reload its configuration$/m,
    () =>
      "Samba (smbd) did not take the new configuration, so the old one was put back. Look in the container's log for errors from smbd, or restart the container",
  ],
  [
    /^the name '(.+)' is taken by another account$/m,
    (m) =>
      `the name '${m[1]}' is used by one of the container's own accounts, such as root or daemon, in upper or lower case. Choose another name`,
  ],
  [
    /^Samba did not accept the user '(.+)'$/m,
    (m) => `Samba (smbpasswd) did not accept the user '${m[1]}'. Samba's reason is in the details`,
  ],
  [
    /^Samba did not accept the new password for '(.+)'$/m,
    (m) =>
      `Samba (smbpasswd) did not accept the new password for '${m[1]}'. Samba's reason is in the details. Try another password`,
  ],
  [
    /^the folder \/shares does not exist$/m,
    () =>
      "the folder /shares does not exist in the container. Mount the folder for the shares at /shares in compose.yaml",
  ],
  [
    /^could not create (\/shares\/.+)$/m,
    (m) =>
      `the folder ${m[1]} could not be created. Check that root in the container can write to the folder mounted at /shares. A network drive may not allow it`,
  ],
];

/** The plain message for a known text, or undefined when no rule matches. */
export function plainError(text: string): string | undefined {
  for (const [pattern, message] of RULES) {
    const match = pattern.exec(text);
    if (match !== null) return message(match);
  }
  return undefined;
}
