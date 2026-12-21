import { isIP, isIPv4 } from "node:net";

/** The web UI's settings, from the container's environment variables. */
export interface Settings {
  /** The address inside the container that the web UI listens on. */
  address: string;
  port: number;
  /** The only address that smbd listens on, and the web UI too unless WEBUI_ADDRESS is set. */
  lanAddress: string | undefined;
  /** A session ends after this long without a request. */
  sessionIdleMinutes: number;
  /** A session ends this long after the login, also when it is in use. */
  sessionMaxMinutes: number;
  /** The reverse proxy's address or network. Only its word is taken for who the visitor is. */
  trustedProxy: string | undefined;
  /** Where the web UI is reached, such as "http://192.168.1.10:8445". Only used in the log. */
  url: string | undefined;
  /** The audit log is rotated when it would grow past this many bytes. */
  auditLogMaxBytes: number;
}

const THIRTY_DAYS = 30 * 24 * 60;

type Environment = Readonly<Record<string, string | undefined>>;

function wholeNumber(
  env: Environment,
  name: string,
  range: { min: number; max: number; standard: number },
): number {
  const text = env[name] || String(range.standard);
  const value = /^\d{1,9}$/.test(text) ? Number(text) : Number.NaN;
  if (value >= range.min && value <= range.max) return value;
  throw new Error(
    `${name} must be a whole number from ${range.min} to ${range.max}, not '${text}'`,
  );
}

/** The size limit of the audit log in bytes, from AUDIT_LOG_MAX_MB (MiB). Also used by the CLI. */
export function auditLogMaxBytes(env: Environment): number {
  return wholeNumber(env, "AUDIT_LOG_MAX_MB", { min: 1, max: 1024, standard: 10 }) * 1024 * 1024;
}

/** The server's own address on the LAN, from LAN_IP. Also used by the service layer. */
export function lanAddress(env: Environment): string | undefined {
  const text = env.LAN_IP;
  if (!text) return undefined;
  const first = Number(text.split(".", 1)[0]);
  // Not "every address" (0), this computer itself (127), or multicast, reserved and broadcast (224-255).
  if (isIPv4(text) && first > 0 && first !== 127 && first < 224) return text;
  throw new Error(
    `LAN_IP must be the server's own IPv4 address on the LAN, such as 192.168.1.10, not '${text}'`,
  );
}

function listenAddress(env: Environment): string {
  const address = env.WEBUI_ADDRESS || lanAddress(env) || "0.0.0.0";
  if (isIP(address) !== 0) return address;
  throw new Error(`WEBUI_ADDRESS must be an IP address, not '${address}'`);
}

function proxyNetwork(env: Environment): string | undefined {
  const text = env.TRUSTED_PROXY;
  if (!text) return undefined;
  const [address = "", prefix, ...rest] = text.split("/");
  const bits = isIP(address) === 4 ? 32 : 128;
  // A prefix of 0 would trust everyone.
  const validPrefix =
    prefix === undefined || (/^[1-9]\d{0,2}$/.test(prefix) && Number(prefix) <= bits);
  if (isIP(address) !== 0 && !address.includes("%") && validPrefix && rest.length === 0)
    return text;
  throw new Error(
    `TRUSTED_PROXY must be one IP address or network, such as 172.20.0.0/16, not '${text}'`,
  );
}

function webuiUrl(env: Environment): string | undefined {
  const text = env.WEBUI_URL;
  if (!text) return undefined;
  const url = URL.canParse(text) ? new URL(text) : undefined;
  // Nothing may follow the host and port, and no user name may come before them.
  if (url && /^https?:$/.test(url.protocol) && [url.origin, `${url.origin}/`].includes(url.href)) {
    return url.origin;
  }
  throw new Error(
    "WEBUI_URL must be http:// or https:// with a host and an optional port, such as http://192.168.1.10:8445. Is LAN_IP set?",
  );
}

/** Throws on the first value that cannot be used. An empty value means the default. */
export function readSettings(env: Environment): Settings {
  return {
    address: listenAddress(env),
    // Ports below 1024 may need root, which the web UI does not have.
    port: wholeNumber(env, "WEBUI_PORT", { min: 1024, max: 65535, standard: 8080 }),
    lanAddress: lanAddress(env),
    sessionIdleMinutes: wholeNumber(env, "SESSION_IDLE_MINUTES", {
      min: 1,
      max: THIRTY_DAYS,
      standard: 60,
    }),
    sessionMaxMinutes: wholeNumber(env, "SESSION_MAX_MINUTES", {
      min: 1,
      max: THIRTY_DAYS,
      standard: 12 * 60,
    }),
    trustedProxy: proxyNetwork(env),
    url: webuiUrl(env),
    auditLogMaxBytes: auditLogMaxBytes(env),
  };
}
