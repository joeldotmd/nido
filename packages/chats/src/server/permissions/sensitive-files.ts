import path from "node:path";

// Sensitive files: Chats never answers a request that touches one by rule. It
// always goes to the user, even inside the chat's folder.

/** Folders whose whole contents are sensitive: Git's own, and keys and cloud sign-ins. */
const sensitiveFolders = new Set([".git", ".ssh", ".aws", ".gnupg"]);

/** Names of private key files with no extension. */
const keyNames = new Set([
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_ecdsa_sk",
  "id_ed25519_sk",
]);

/** Extensions of key and certificate files. */
const keyExtensions = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".crt",
  ".cer",
  ".der",
  ".jks",
  ".keystore",
]);

/** Whether `name` is a `.env` file: `.env`, `.env.local`, `production.env`. */
const isEnvFile = (name: string) =>
  name === ".env" || name.startsWith(".env.") || name.endsWith(".env");

/**
 * Whether `file` is sensitive: a `.env` file, a key or certificate file, or anything in Git's own
 * folder, `.ssh`, `.aws` or `.gnupg`. Names are compared in lowercase, since some systems don't
 * tell `.ENV` from `.env`.
 */
export function isSensitivePath(file: string): boolean {
  const names = file.toLowerCase().split(/[\\/]/).filter(Boolean);
  const name = names.at(-1);
  if (name === undefined) return false;
  if (names.some((folder) => sensitiveFolders.has(folder))) return true;
  return isEnvFile(name) || keyNames.has(name) || keyExtensions.has(path.extname(name));
}
