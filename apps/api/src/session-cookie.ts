import { createHash } from "node:crypto";

// Ask for 400 days of cookie storage. Core enforces the shorter inactivity limit.
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

function cookieName(host: string, secure: boolean): string {
  // Cookies span ports. Include the port in the hash so two local copies can coexist.
  const place = createHash("sha256").update(host).digest("hex").slice(0, 16);
  return `${secure ? "__Host-" : ""}nido-${place}`;
}

export function sessionCookie(
  token: string,
  session: { host: string; origin: string },
  maxAgeSeconds = MAX_AGE_SECONDS,
): string {
  const secure = session.origin.startsWith("https://");
  return [
    `${cookieName(session.host, secure)}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export const clearedSessionCookie = (session: { host: string; origin: string }) =>
  sessionCookie("", session, 0);

export function sessionTokens(cookies: string | undefined, host: string): string[] {
  const names = [cookieName(host, true), cookieName(host, false)];
  return (cookies ?? "").split(";").flatMap((cookie) => {
    const [name, value] = cookie.trim().split("=", 2);
    return name && value && names.includes(name) ? [value] : [];
  });
}
