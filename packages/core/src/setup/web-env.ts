import { join } from "node:path";
import { userFolder } from "./user-folders.js";

/**
 * The `web.env` beside the Home locator, which only sets `NIDO_TRUSTED_HOSTS` for an installed
 * copy. A dev build reads its checkout's `.env` instead. Null when there's no config folder.
 */
export function webEnvPath(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform = process.platform,
  homedir?: () => string,
): string | null {
  const configFolder = userFolder("config", env, platform, homedir);
  return configFolder ? join(configFolder, "nido", "web.env") : null;
}

/**
 * Comma-separated hostnames, trimmed and case-insensitive. A leading dot, as in `.example.com`,
 * trusts that domain and every subdomain. List only addresses that the owner alone can reach, such
 * as a tunnel behind a login.
 */
export function parseTrustedHosts(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((hostname) => hostname.trim().toLowerCase())
    .filter((hostname) => hostname !== "");
}

/** This computer, as it appears in an address bar. */
export const LOOPBACK_HOSTNAMES: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** A leading dot includes the domain itself and all its subdomains. */
export function isTrustedHostname(hostname: string, trustedHosts: readonly string[]): boolean {
  return trustedHosts.some((trusted) =>
    trusted.startsWith(".")
      ? trusted.length > 1 && (hostname === trusted.slice(1) || hostname.endsWith(trusted))
      : hostname === trusted,
  );
}
