import { uuidv7, UUID } from "uuidv7";

/**
 * Generates a canonical, time-ordered UUIDv7 identifier (RFC 9562).
 */
export function createId(): string {
  return uuidv7();
}

/**
 * Checks if a string is a valid UUIDv7 identifier.
 */
export function isValidUuidv7(id: unknown): id is string {
  if (typeof id !== "string") return false;
  try {
    const parsed = UUID.parse(id);
    return parsed.getVersion() === 7 && parsed.getVariant() === "VAR_10";
  } catch {
    return false;
  }
}
