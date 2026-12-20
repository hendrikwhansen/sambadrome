import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { CONTROL_CHARACTERS } from "../config/schema.ts";
import { ServiceError } from "../errors.ts";

const COST = { N: 2 ** 15, r: 8, p: 3 }; // 32 MB, as strong as OWASP's other scrypt settings
const SALT_BYTES = 16;
const KEY_BYTES = 32;

// scrypt$<N>$<r>$<p>$<salt>$<key>, so that the cost can be raised later without a new file version.
// The limits keep a damaged file from using all memory.
export const HASH_PATTERN =
  /^scrypt\$(\d{4,6})\$(\d)\$(\d{1,2})\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

/** True when the text has the hash format and a cost that scrypt can use. */
export function isUsableHash(hash: string): boolean {
  const match = HASH_PATTERN.exec(hash);
  if (!match) return false;
  const [N, r, p] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return N >= 2 && (N & (N - 1)) === 0 && r >= 1 && p >= 1;
}

function derive(password: string, salt: Buffer, cost: typeof COST): Promise<Buffer> {
  // The same letters can be typed as different code points, depending on the system.
  const text = password.normalize("NFC");
  const options = { ...cost, maxmem: 256 * cost.N * cost.r };
  return new Promise((resolve, reject) => {
    scrypt(text, salt, KEY_BYTES, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

/** Throws when the text cannot be an admin password. */
export function checkAdminPassword(password: string, field: string): void {
  const invalid = (message: string) => new ServiceError("invalid", message, { field });
  const length = [...password].length;
  if (length < 12) throw invalid("the password must have at least 12 characters");
  if (length > 1024) throw invalid("the password must have at most 1024 characters");
  if (!password.isWellFormed() || CONTROL_CHARACTERS.test(password)) {
    throw invalid("the password must not contain control characters");
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt, COST);
  return [
    "scrypt",
    COST.N,
    COST.r,
    COST.p,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [, N, r, p, salt = "", key = ""] = HASH_PATTERN.exec(hash) ?? [];
  if (key === "") throw new Error("the password hash has an unknown format");
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  const actual = await derive(password, Buffer.from(salt, "base64url"), cost);
  return timingSafeEqual(actual, Buffer.from(key, "base64url"));
}
