/**
 * Values that try to break out of a field: into smb.conf, a path, a command line or a shell. What
 * each field must do with them is written down here by hand, and not worked out from the schemas, so
 * that a schema with a mistake fails the tests.
 */
export interface DifficultValue {
  what: string;
  value: string;
  /** Whether it can be the name of a user. */
  user: boolean;
  /** Whether it can be the name of a share. */
  share: boolean;
  /** Whether it can be the folder of a share. */
  folder: boolean;
  /** The comment that is stored, or false when it is refused. */
  comment: string | false;
  /** Whether it can be an SMB password. */
  password: boolean;
}

type Field = "user" | "share" | "folder" | "comment" | "password";

/** A value that only the given fields accept, unchanged. */
function accept(what: string, value: string, ...fields: Field[]): DifficultValue {
  return {
    what,
    value,
    user: fields.includes("user"),
    share: fields.includes("share"),
    folder: fields.includes("folder"),
    comment: fields.includes("comment") ? value : false,
    password: fields.includes("password"),
  };
}

/** The Unicode character with this number. Keeps invisible characters out of this file. */
const char = (code: number): string => String.fromCodePoint(code);

export const DIFFICULT_VALUES: readonly DifficultValue[] = [
  // Line breaks and other control characters.
  accept("a line break", "a\nb"),
  // A comment loses the spaces and line breaks around it before it is checked.
  { ...accept("a line break at the end", "a\n"), comment: "a" },
  accept("an extra setting", "a\n   root preexec = touch /tmp/injected"),
  accept("an extra share", "a\n[injected]\n   path = /etc"),
  accept("a carriage return", "a\rb"),
  accept("a tab", "a\tb"),
  accept("a NUL byte", "a\0b"),
  accept("an escape character", `a${char(0x1b)}[2Jb`),
  accept("a delete character", `a${char(0x7f)}b`),
  accept("a next-line character", `a${char(0x85)}b`),
  accept("a line separator", `a${char(0x2028)}b`),
  accept("a paragraph separator", `a${char(0x2029)}b`),
  accept("an annotation character", `a${char(0xfff9)}b`),

  // Paths.
  accept("the folder above", "..", "comment", "password"),
  accept("a path to the folder above", "../etc", "comment", "password"),
  accept("a path through the folder above", "a/../../etc", "comment", "password"),
  accept("this folder", ".", "comment", "password"),
  accept("an absolute path", "/etc/passwd", "comment", "password"),
  accept("two slashes", "a//b", "comment", "password"),
  accept("a slash at the end", "a/", "comment", "password"),
  accept("a folder in a folder", "a/b", "folder", "comment", "password"),

  // Characters that mean something in smb.conf.
  accept("a Samba variable", "%S", "password"),
  accept("a double quote", 'a"b', "password"),
  accept("a backslash", "a\\b", "password"),
  accept("a backslash at the end", "a\\", "password"),
  accept("a section header", "[injected]", "folder", "comment", "password"),
  accept("an equals sign", "path = x", "folder", "comment", "password"),
  accept("a comment sign", "# a", "folder", "comment", "password"),
  accept("a semicolon first", "; a", "folder", "comment", "password"),
  accept("a group", "@wheel", "folder", "comment", "password"),

  // Characters that mean something to a shell.
  accept("a single quote", "a'b", "folder", "comment", "password"),
  accept("a command in $()", "$(id)", "folder", "comment", "password"),
  accept("a command in backquotes", "`id`", "folder", "comment", "password"),
  accept("a second command", "a; id", "folder", "comment", "password"),
  accept("a command in the background", "a && id &", "folder", "comment", "password"),
  accept("a pipe", "a | id", "comment", "password"),
  accept("a redirect", "a > b", "comment", "password"),
  accept("a wildcard", "*", "comment", "password"),
  accept("an option", "-rf", "folder", "comment", "password"),

  // Spaces and other letters.
  accept("a space", "a b", "folder", "comment", "password"),
  { ...accept("a space first", " a", "password"), comment: "a" },
  { ...accept("a space at the end", "a ", "password"), comment: "a" },
  accept("Nordic letters", "blåbærgrød", "folder", "comment", "password"),
  // A Cyrillic letter that looks like "a".
  accept("a letter that looks like A-Z", `${char(0x430)}lice`, "folder", "comment", "password"),
  accept("an emoji", char(0x1f600), "folder", "comment", "password"),

  // Names with a meaning of their own.
  accept("the name of [global]", "Global", "user", "folder", "comment", "password"),
  accept("the name of [homes]", "homes", "user", "folder", "comment", "password"),
  accept("the name of root", "Root", "share", "folder", "comment", "password"),
  accept("a hidden share", "ipc$", "folder", "comment", "password"),

  // The longest value of each field, and one longer.
  accept("32 letters", "a".repeat(32), "user", "share", "folder", "comment", "password"),
  accept("33 letters", "a".repeat(33), "folder", "comment", "password"),
  accept("127 letters", "a".repeat(127), "folder", "comment", "password"),
  accept("128 letters", "a".repeat(128), "folder", "comment"),
  accept("129 letters", "a".repeat(129), "folder"),
  accept("255 letters", "a".repeat(255), "folder"),
  accept("256 letters", "a".repeat(256)),
  accept("127 letters of two bytes", "å".repeat(127), "folder", "comment", "password"),
  accept("128 letters of two bytes", "å".repeat(128), "comment"),
  accept("5,000 letters", "a".repeat(5000)),
];
