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
  if (site !== undefined) return site === "same-origin" ? origin : null;
  try {
    return new URL(origin).host === requestHost(headers) ? origin : null;
  } catch {
    return null;
  }
}

export function visitorOf(headers: Headers): string {
  if (isThisComputer(headers)) return "this computer";
  // The tunnel appends the visitor's address. Earlier entries can come from the visitor.
  const last = [headers["x-forwarded-for"]].flat().join(",").split(",").at(-1)?.trim() ?? "";
  return isIP(last) === 0 ? "unknown" : last;
}
