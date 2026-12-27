import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const CODE_CHARACTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

/** A random token safe to use in a URL fragment, cookie, or bearer header. */
export function createSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** A code for typing, with easily confused characters such as O and 0 left out. */
export function createSignInCode(): string {
  const characters = Array.from(
    { length: CODE_LENGTH },
    () => CODE_CHARACTERS[randomInt(CODE_CHARACTERS.length)],
  ).join("");
  return `${characters.slice(0, CODE_LENGTH / 2)}-${characters.slice(CODE_LENGTH / 2)}`;
}

/** Accepts lowercase letters and ignores spaces and dashes, including those inserted by keyboards. */
export function normalizeSignInCode(typed: string): string {
  return typed.replace(/[\s\p{Pd}]/gu, "").toUpperCase();
}

/** The value to keep when only a later comparison needs the secret. */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** Compares a submitted secret with its stored hash in constant time for valid hashes. */
export function secretMatches(secret: string, hash: string): boolean {
  const given = createHash("sha256").update(secret).digest();
  const kept = Buffer.from(hash, "hex");
  return kept.length === given.length && timingSafeEqual(given, kept);
}
