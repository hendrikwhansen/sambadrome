import { CONTROL_CHARACTERS } from "../config/schema.ts";
import { ServiceError } from "../errors.ts";

const SHORT_PASSWORD = 8;

/** Throws when Samba cannot use the password. Returns whether it is short enough to warn about. */
export function checkPassword(password: string): { short: boolean } {
  const invalid = (message: string) => new ServiceError("invalid", message, { field: "password" });
  const length = [...password].length;
  if (length === 0) throw invalid("the password must not be empty");
  if (!password.isWellFormed() || CONTROL_CHARACTERS.test(password)) {
    throw invalid("the password must not contain control characters");
  }
  if (length > 127 || Buffer.byteLength(password) > 254) {
    throw invalid("the password must be at most 127 characters and 254 bytes");
  }
  return { short: length < SHORT_PASSWORD };
}
