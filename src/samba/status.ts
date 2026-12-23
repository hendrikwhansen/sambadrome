import { z } from "zod";
import { type Config, sameName, shareFolder } from "../config/schema.ts";
import { localTime } from "../time.ts";
import type { Smbctl } from "./smbctl.ts";

export interface Connection {
  user: string;
  address: string;
  protocol: string;
  encryption: string;
  share: string;
  since: Date | undefined;
}

export interface OpenFile {
  share: string;
  file: string;
  user: string;
}

export interface RunningStatus {
  running: true;
  version: string;
  connections: Connection[];
  openFiles: OpenFile[];
}

export type SambaStatus = { running: false } | RunningStatus;

const UNKNOWN = "unknown";

// Every field is optional and unknown keys are allowed, so a newer Samba does not break the status.
const pid = z.union([z.string(), z.number()]);
const serverId = z.looseObject({ pid: pid.optional() });
const encryption = z.looseObject({ cipher: z.string().optional(), degree: z.string().optional() });

const session = z.looseObject({
  session_id: pid.optional(),
  server_id: serverId.optional(),
  username: z.string().optional(),
  remote_machine: z.string().optional(),
  session_dialect: z.string().optional(),
  encryption: encryption.optional(),
});

const tcon = z.looseObject({
  service: z.string().optional(),
  session_id: pid.optional(),
  server_id: serverId.optional(),
  machine: z.string().optional(),
  connected_at: z.string().optional(),
  encryption: encryption.optional(),
});

const openFile = z.looseObject({
  service_path: z.string().optional(),
  filename: z.string().optional(),
  opens: z.record(z.string(), z.looseObject({ server_id: serverId.optional() })).default({}),
});

const statusSchema = z.looseObject({
  version: z.string().optional(),
  sessions: z.record(z.string(), session).default({}),
  tcons: z.record(z.string(), tcon).default({}),
  open_files: z.record(z.string(), openFile).default({}),
});

type Session = z.infer<typeof session>;
type Tcon = z.infer<typeof tcon>;

const text = (value: string | undefined): string => value ?? UNKNOWN;
const same = (a: string | number | undefined, b: string | number | undefined): boolean =>
  a !== undefined && b !== undefined && String(a) === String(b);

// Observed with smbstatus --json (Samba 4.23.14) and smbclient against the image:
//   no encryption:      session { cipher "-", degree "none" },        tcon { cipher "-", degree "none" }
//   --client-protection=encrypt, before the first request on the share:
//                       session { cipher "AES-128-GCM", degree "partial" }, tcon { cipher "-", degree "none" }
//   the same, after the first request (such as ls) on the share:
//                       session { cipher "AES-128-GCM", degree "partial" }, tcon { cipher "AES-128-GCM", degree "full" }
// So the tcon says "none" until the first request on the share and then has the cipher with degree
// "full", while the session stays "partial": it is not known whether all of its traffic is
// encrypted. The tcon's cipher is shown when it has one, "partial" is shown as unknown, never as off.
function describeEncryption(value: z.infer<typeof encryption> | undefined): string | undefined {
  if (value === undefined || (value.cipher === undefined && value.degree === undefined)) {
    return undefined;
  }
  if (value.cipher === "-" || value.degree === "none") return "off";
  if (value.degree === "partial") return UNKNOWN;
  return value.cipher ?? UNKNOWN;
}

/** The tcon decides, unless it says "none": then the session does, which may be encrypted. */
function encryptionOf(tconn: Tcon, owner: Session | undefined): string {
  const ofTcon = describeEncryption(tconn.encryption);
  if (ofTcon !== undefined && ofTcon !== "off") return ofTcon;
  return describeEncryption(owner?.encryption) ?? ofTcon ?? UNKNOWN;
}

/** Turns the answer of smbstatus --json into connections and open files. */
export function parseStatus(json: string, config: Config): RunningStatus {
  let parsed: z.infer<typeof statusSchema>;
  try {
    parsed = statusSchema.parse(JSON.parse(json));
  } catch {
    throw new Error("the answer from smbstatus is in a form Sambadrome cannot read");
  }
  const sessions = Object.entries(parsed.sessions).map(([key, value]) => ({
    id: value.session_id ?? key,
    value,
  }));
  const tcons = Object.values(parsed.tcons);
  const sessionOf = (tconn: Tcon): Session | undefined =>
    sessions.find((candidate) => same(candidate.id, tconn.session_id))?.value;

  const connections = tcons.map((tconn): Connection => {
    const owner = sessionOf(tconn);
    const connected = tconn.connected_at === undefined ? undefined : new Date(tconn.connected_at);
    return {
      user: text(owner?.username),
      address: text(owner?.remote_machine ?? tconn.machine),
      protocol: text(owner?.session_dialect),
      encryption: encryptionOf(tconn, owner),
      share: text(tconn.service),
      since: connected !== undefined && !Number.isNaN(connected.getTime()) ? connected : undefined,
    };
  });

  const shareOf = (servicePath: string | undefined, openPid: string | number | undefined) => {
    if (servicePath === undefined) return UNKNOWN;
    const named = config.shares.filter((share) => shareFolder(share) === servicePath);
    if (named.length === 1) return named[0]?.name ?? servicePath;
    if (named.length > 1) {
      const used = named.filter((share) =>
        tcons.some(
          (tconn) =>
            same(tconn.server_id?.pid, openPid) &&
            tconn.service !== undefined &&
            sameName(tconn.service, share.name),
        ),
      );
      if (used.length === 1) return used[0]?.name ?? servicePath;
    }
    return servicePath;
  };

  const openFiles: OpenFile[] = [];
  for (const file of Object.values(parsed.open_files)) {
    for (const open of Object.values(file.opens)) {
      const openPid = open.server_id?.pid;
      const owner = sessions.find((candidate) => same(candidate.value.server_id?.pid, openPid));
      openFiles.push({
        share: shareOf(file.service_path, openPid),
        file: text(file.filename),
        user: text(owner?.value.username),
      });
    }
  }

  const order = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  connections.sort(
    (a, b) => order(a.user, b.user) || order(a.share, b.share) || order(a.address, b.address),
  );
  openFiles.sort((a, b) => order(a.share, b.share) || order(a.file, b.file));
  return { running: true, version: text(parsed.version), connections, openFiles };
}

/** The status of Samba: not running, or its connections and open files. */
export async function readStatus(smbctl: Smbctl, config: Config): Promise<SambaStatus> {
  const json = await smbctl.status();
  return json === undefined ? { running: false } : parseStatus(json, config);
}

export const CONNECTION_COLUMNS = [
  "User",
  "Address",
  "Protocol",
  "Encryption",
  "Share",
  "Since",
] as const;

export function connectionCells(connection: Connection): string[] {
  return [
    connection.user,
    connection.address,
    connection.protocol,
    connection.encryption,
    connection.share,
    connection.since === undefined ? UNKNOWN : localTime(connection.since),
  ];
}

export const OPEN_FILE_COLUMNS = ["Share", "File", "User"] as const;

export function openFileCells(file: OpenFile): string[] {
  return [file.share, file.file, file.user];
}
