import { isIP } from "node:net";

/** The web UI's settings, from the container's environment variables. */
export interface Settings {
  /** The address inside the container that the web UI listens on. */
  address: string;
  port: number;
}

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

function listenAddress(env: Environment): string {
  const address = env.WEBUI_ADDRESS || "0.0.0.0";
  if (isIP(address) !== 0) return address;
  throw new Error(`WEBUI_ADDRESS must be an IP address, not '${address}'`);
}

/** Throws on the first value that cannot be used. An empty value means the default. */
export function readSettings(env: Environment): Settings {
  return {
    address: listenAddress(env),
    // Ports below 1024 may need root, which the web UI does not have.
    port: wholeNumber(env, "WEBUI_PORT", { min: 1024, max: 65535, standard: 8080 }),
  };
}
