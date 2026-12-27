import { isTrustedHostname } from "@nido/core";
import type { FastifyReply, FastifyRequest } from "fastify";

// The API listens on 127.0.0.1 only. Checking Host blocks DNS rebinding (a public name that
// resolves to 127.0.0.1); checking Origin blocks other websites calling it from the browser.
export const LOOPBACK_HOSTNAMES: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

/** How many different refused hostnames the guard logs before it goes quiet. */
export const MAX_LOGGED_HOSTNAMES = 20;

/**
 * Refuses requests whose Host or Origin isn't this computer or one of the owner's
 * `trustedHosts`, with any scheme or port. Runs before every route. The reply stays plain; the
 * hint for the owner goes to `warn` (the API's terminal), once per refused hostname, for the first
 * `MAX_LOGGED_HOSTNAMES` of them.
 */
export function createLoopbackGuard(
  trustedHosts: readonly string[] = [],
  warn: (line: string) => void = console.error,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  const isAllowedHostname = (hostname: string) =>
    LOOPBACK_HOSTNAMES.includes(hostname) || isTrustedHostname(hostname, trustedHosts);

  function isAllowedUrl(url: string): boolean {
    try {
      return isAllowedHostname(new URL(url).hostname);
    } catch {
      return false;
    }
  }

  function hostnameOf(url: string): string | undefined {
    try {
      return new URL(url).hostname;
    } catch {
      return undefined;
    }
  }

  // Only the first few refused hostnames help the owner (the one to add to NIDO_TRUSTED_HOSTS).
  // Capping the list keeps a page that makes up endless subdomains (DNS rebinding) from growing
  // memory and the log without limit.
  const warned = new Set<string>();
  let stoppedLogging = false;

  return async function rejectUntrustedRequests(request, reply) {
    const { host, origin } = request.headers;
    const hostAllowed = host !== undefined && isAllowedUrl(`http://${host}`);
    const originAllowed = origin === undefined || isAllowedUrl(origin);
    if (hostAllowed && originAllowed) return;
    const refused = hostAllowed ? origin : host && `http://${host}`;
    const hostname = refused && hostnameOf(refused);
    if (hostname && !warned.has(hostname)) {
      if (warned.size < MAX_LOGGED_HOSTNAMES) {
        warned.add(hostname);
        warn(`Refused a request for ${hostname}. To allow it, add it to \`NIDO_TRUSTED_HOSTS\`.`);
      } else if (!stoppedLogging) {
        stoppedLogging = true;
        warn("More refused addresses aren't logged.");
      }
    }
    await reply.code(403).send({
      error: {
        code: "forbidden-host",
        message: "Address not allowed.",
      },
    });
  };
}
