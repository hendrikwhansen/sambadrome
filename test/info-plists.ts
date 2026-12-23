// Unusual Info.plist files of a Time Machine backup, with the band size that Samba reads in each.
// The unit test reads them with Sambadrome, and the integration test asks Samba in the image.

const KEY = "<key>band-size</key>";
const SIZE = "<integer>1000000000</integer>";
const OTHER = "<integer>2000000000</integer>";

const plist = (...lines: string[]): string =>
  ['<?xml version="1.0" encoding="UTF-8"?>', '<plist version="1.0">', "<dict>", ...lines, "</dict>"]
    .concat("</plist>", "")
    .join("\n");

export interface InfoPlist {
  title: string;
  text: string;
  /** Left out when the backup is not counted. */
  bandSize?: number;
}

export const infoPlists: InfoPlist[] = [
  { title: "lines that end in LF", text: plist(KEY, SIZE), bandSize: 1_000_000_000 },
  {
    title: "lines that end in CRLF",
    text: plist(KEY, SIZE).replaceAll("\n", "\r\n"),
    bandSize: 1_000_000_000,
  },
  { title: "other text after the key on its line", text: plist(`${KEY} <!-- -->`, SIZE) },
  { title: "a space after the key on its line", text: plist(`${KEY} `, SIZE) },
  { title: "text before the key on its line", text: plist(`<dict>${KEY}`, SIZE) },
  { title: "a first key without a number", text: plist(KEY, "<string/>", KEY, SIZE) },
  // Such a line is not a key to Samba: it looks on, and takes the next one.
  {
    title: "a later key after one with other text",
    text: plist(`${KEY}x`, SIZE, KEY, OTHER),
    bandSize: 2_000_000_000,
  },
  { title: "two keys with a number", text: plist(KEY, SIZE, KEY, OTHER), bandSize: 1_000_000_000 },
];
