import { isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import { LOOPBACK_HOSTNAMES } from "./loopback-guard.js";

type Headers = FastifyRequest["headers"];

const MAX_ADDRESS_LENGTH = 300;

export function requestHost({ host }: Headers): string {
  return (host ?? "").toLowerCase();
}

export function isThisComputer(headers: Headers): boolean {
  try {
    return LOOPBACK_HOSTNAMES.includes(new URL(`http://${requestHost(headers)}`).hostname);
  } catch {
    return false;
  }
}

const isChange = (method: string) => method !== "GET" && method !== "HEAD";

export function isFromOwnPage(method: string, headers: Headers, origin: string): boolean {
  if (isChange(method)) return headers.origin === origin;
  // On plain HTTP a browser can omit both headers. GET and HEAD must stay read-only.
  const site = headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return false;
  return headers.origin === undefined || headers.origin === origin;
}

export function signInOrigin(headers: Headers): string | null {
  const { origin } = headers;
  const site = headers["sec-fetch-site"];
  if (origin === undefined || origin.length > MAX_ADDRESS_LENGTH) return null;
  // A proxy can rewrite Host. When available, use the browser's same-origin check.
  try {
    const page = new URL(origin);
    // Later requests must match this Origin exactly.
    if (page.origin !== origin) return null;
    if (site !== undefined) return site === "same-origin" ? origin : null;
    return page.host === requestHost(headers) ? origin : null;
  } catch {
    return null;
  }
}

export function visitorOf(headers: Headers): string {
  if (isThisComputer(headers)) return "this computer";
  // The tunnel appends the visitor's address. Earlier entries can come from the visitor.
  const last = [headers["x-forwarded-for"]].flat().join(",").split(",").at(-1)?.trim() ?? "";
  const version = isIP(last);
  if (version === 0) return "unknown";
  return version === 6 ? ipv6Network(last) : last;
}

/** Changing addresses within a /64 must not reset the code attempt limit. */
function ipv6Network(address: string): string {
  const short = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  // Count IPv4-mapped addresses separately. They all share the same /64.
  if (short.startsWith("::ffff:")) return short;
  const [start = "", end] = short.split("::");
  const groups = start === "" ? [] : start.split(":");
  const last = end ? end.split(":") : [];
  while (end !== undefined && groups.length + last.length < 8) groups.push("0");
  return `${[...groups, ...last].slice(0, 4).join(":")}::/64`;
}
