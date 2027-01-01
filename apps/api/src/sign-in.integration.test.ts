import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPairing,
  openConnectedApps,
  proveProgramKey,
  readProgramKey,
  type Access,
} from "@nido/core";
import type { ConnectedApp, Device, NewDeviceCode } from "@nido/core/content-contract";
import { buildSampleHome, type SampleHome } from "@nido/core/testing";
import Fastify, { type FastifyInstance } from "fastify";
import { createApiApp } from "./app.js";
import { registerDevicesRoutes } from "./devices-routes.js";
import { requireSender } from "./request-sender.js";
import { requireRouteActions, type ListedRoute } from "./route-actions.js";

const LOCAL = "127.0.0.1:6436";
const LOCAL_ORIGIN = `http://${LOCAL}`;
const TUNNEL = "nido.example.com";
const TUNNEL_ORIGIN = `https://${TUNNEL}`;
const PLAIN = "nido.tail.example:6436";

let base: string;
let home: SampleHome;
let accessFolder: string;
let app: FastifyInstance;
let routes: readonly ListedRoute[] = [];

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-sign-in-"));
  home = await buildSampleHome(join(base, "home"), { variant: "full" });
  const webAppPath = join(base, "dist");
  await mkdir(join(webAppPath, "assets"), { recursive: true });
  await writeFile(join(webAppPath, "index.html"), "<title>Nido</title>");
  accessFolder = join(base, "access");
  app = await createApiApp({
    homePath: home.homePath,
    accessFolder,
    webAppPath,
    chatsSocket: join(base, "no-chats.sock"),
    trustedHosts: [TUNNEL, "nido.tail.example"],
    checkSignInsEveryMs: 100,
    onRoutes: (listed) => (routes = listed),
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await rm(base, { recursive: true, force: true });
});

const signIn = (payload: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: "/v1/sign-in",
    payload,
    headers: { host: LOCAL, origin: LOCAL_ORIGIN, ...headers },
  });

/** Signs a browser in at `origin` and gives its cookie. */
async function cookieAt(origin: string): Promise<string> {
  const { link } = await createPairing(accessFolder);
  const answer = await signIn({ link }, { host: new URL(origin).host, origin });
  expect(answer.statusCode).toBe(200);
  return String(answer.headers["set-cookie"]).split(";")[0]!;
}

const settings = (headers: Record<string, string>, method: "GET" | "PATCH" = "GET") =>
  app.inject({
    method,
    url: "/v1/settings",
    headers,
    ...(method === "PATCH" && { payload: { unset: ["appearance.theme"] } }),
  });

const addressOf = (url: string) =>
  url.replace(":nestId", home.nests[0]!.id).replace(/:\w+/g, home.nests[0]!.id).replace("*", "x");

/** Its real address, for streams. The app can listen only once. */
let address: Promise<string> | undefined;
const listening = () => (address ??= app.listen({ host: "127.0.0.1", port: 0 }));

describe("the route list", () => {
  it("stops the API from starting when a route states no action", async () => {
    const bare = Fastify();
    requireRouteActions(bare);
    bare.get("/v1/new", async () => ({}));
    const problem = await bare.ready().then(
      () => null,
      (error: unknown) => String(error),
    );
    expect(problem).toContain("no action stated for `GET /v1/new`");
  });

  it("opens only the health answer, the sign-in and the Web app's files to anyone", () => {
    const open = routes.filter(({ action }) => action?.startsWith("open."));
    expect([...new Set(open.map(({ method, url }) => `${method} ${url}`))].sort()).toEqual([
      "GET /*",
      "GET /v1/health",
      "HEAD /*",
      "HEAD /v1/health",
      "POST /v1/sign-in",
    ]);
  });

  it("refuses every other route without a sender, unknown addresses under /v1 included", async () => {
    const closed = routes.filter(({ action }) => !action?.startsWith("open."));
    expect(closed.length).toBeGreaterThan(60);
    for (const { method, url } of [...closed, { method: "GET", url: "/v1/made-up" }]) {
      for (const headers of [
        { host: LOCAL },
        { host: LOCAL, origin: LOCAL_ORIGIN, cookie: "nido=made-up" },
        { host: LOCAL, authorization: "Bearer made-up" },
      ]) {
        const answer = await app.inject({ method: method as "GET", url: addressOf(url), headers });
        expect(`${method} ${url} ${answer.statusCode}`).toBe(`${method} ${url} 401`);
        if (method !== "HEAD") {
          expect(answer.json<unknown>()).toEqual({
            error: {
              code: "not-signed-in",
              message: "Not signed in.",
            },
          });
        }
        expect(answer.headers["cross-origin-resource-policy"]).toBe("same-origin");
      }
    }
  });

  it("changes nothing in the Home on any GET", async () => {
    const nest = home.nests[0]!;
    const headers = {
      host: LOCAL,
      authorization: `Bearer ${await readProgramKey(accessFolder)}`,
    };
    // Nido builds each Nest's catalog on the first read. That's a cache, so it's built first.
    await app.inject({ url: `/v1/nests/${nest.id}/pages`, headers });
    const before = await contentsOf(home.homePath);
    const reads = routes.filter(({ method, url }) => method === "GET" && url.startsWith("/v1/"));
    const answered = new Set<string>();
    for (const { url } of reads.filter((route) => !route.url.endsWith("/events"))) {
      for (const query of ["", "?path=inbox", "?path=inbox/budget.xlsx"]) {
        const answer = await app.inject({ url: `${addressOf(url)}${query}`, headers });
        if (answer.statusCode === 200) answered.add(url);
      }
    }
    expect(answered.size).toBeGreaterThan(15);
    expect(await contentsOf(home.homePath)).toEqual(before);
  }, 60_000);
});

/** Every file under `folder` with a hash of its bytes, apart from the rebuildable catalogs. */
async function contentsOf(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Object.fromEntries(
    await Promise.all(
      files.map(async (path): Promise<[string, string]> => [
        path,
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex"),
      ]),
    ),
  );
}

describe("signing in", () => {
  it("sets a cookie scripts can't read, and keeps it to HTTPS on an HTTPS address", async () => {
    const { link } = await createPairing(accessFolder);
    const local = await signIn({ link });
    expect(local.json<unknown>()).toEqual({});
    expect(local.headers["set-cookie"]).toMatch(/^nido-[0-9a-f]{16}=/);
    expect(local.headers["set-cookie"]).toContain("; HttpOnly; SameSite=Strict");
    expect(local.headers["set-cookie"]).not.toContain("Secure");
    const { code } = await createPairing(accessFolder);
    const tunnel = await signIn({ code }, { host: TUNNEL, origin: `https://${TUNNEL}` });
    expect(tunnel.headers["set-cookie"]).toMatch(/^__Host-nido-[0-9a-f]{16}=.*; Secure$/);
  });

  it("gives a used and a made-up link the same answer, and no cookie", async () => {
    const { link } = await createPairing(accessFolder);
    await signIn({ link });
    const answers = await Promise.all([signIn({ link }), signIn({ link: "made-up" })]);
    for (const answer of answers) {
      expect(answer.statusCode).toBe(401);
      expect(answer.headers["set-cookie"]).toBeUndefined();
      expect(answer.json<unknown>()).toEqual({
        error: { code: "wrong-link", message: "The link didn't work. Get a new code below." },
      });
    }
  });

  it("counts tries by the address the tunnel adds last, whatever the visitor sends", async () => {
    const wrong = (forwarded: string) =>
      signIn(
        { code: "AAAA-AAAA" },
        { host: TUNNEL, origin: `https://${TUNNEL}`, "x-forwarded-for": forwarded },
      );
    for (let i = 0; i < 4; i += 1) {
      expect((await wrong(`10.0.0.${i}, 203.0.113.7`)).statusCode).toBe(401);
    }
    const paused = await wrong("10.0.0.9, 203.0.113.7");
    expect(paused.statusCode).toBe(429);
    expect(paused.headers["retry-after"]).toBe("60");
    expect(paused.json().error).toMatchObject({ code: "too-many-tries", retryAfterSeconds: 60 });
    expect((await wrong("203.0.113.8")).statusCode).toBe(401);
  });

  it("refuses a sign-in from another page, and one with no Origin", async () => {
    const { link } = await createPairing(accessFolder);
    const refused = [
      await signIn({ link }, { origin: "http://127.0.0.1:9999" }),
      await signIn({ link }, { "sec-fetch-site": "same-site" }),
      await app.inject({
        method: "POST",
        url: "/v1/sign-in",
        payload: { link },
        headers: { host: LOCAL },
      }),
    ];
    expect(refused.map(({ statusCode }) => statusCode)).toEqual([403, 403, 403]);
    expect((await signIn({ link })).statusCode).toBe(200);
  });

  it("works behind a proxy that changes Host, when the browser vouches for the page", async () => {
    const { link } = await createPairing(accessFolder);
    const origin = `https://${TUNNEL}`;
    const answer = await signIn({ link }, { origin, "sec-fetch-site": "same-origin" });
    const cookie = String(answer.headers["set-cookie"]).split(";")[0]!;
    expect((await settings({ host: LOCAL, cookie, origin }, "PATCH")).statusCode).toBe(200);
    expect(
      (await settings({ host: LOCAL, cookie, origin: LOCAL_ORIGIN }, "PATCH")).statusCode,
    ).toBe(403);
  });
});

describe("a session's address", () => {
  it("finds a valid session after many invalid cookies with the same name", async () => {
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const name = cookie.split("=")[0]!;
    const junk = Array.from({ length: 40 }, (_, i) => `${name}=junk${i}; __Host-${name}=junk${i}`);
    const answer = await settings({ host: LOCAL, cookie: [...junk, cookie].join("; ") });
    expect(answer.statusCode).toBe(200);
  });

  let local: string;
  beforeEach(async () => {
    local = await cookieAt(LOCAL_ORIGIN);
  });

  it("lets Nido's own page read and change", async () => {
    const own = { host: LOCAL, cookie: local };
    expect((await settings({ ...own, "sec-fetch-site": "same-origin" })).statusCode).toBe(200);
    expect((await settings({ ...own, "sec-fetch-site": "none" })).statusCode).toBe(200);
    expect((await settings({ ...own, origin: LOCAL_ORIGIN }, "PATCH")).statusCode).toBe(200);
  });

  it("gives a page on another port nothing, and takes no change from it", async () => {
    const other = { host: LOCAL, cookie: local };
    const page = "http://127.0.0.1:9999";
    expect((await settings({ ...other, "sec-fetch-site": "same-site" })).statusCode).toBe(403);
    expect((await settings({ ...other, origin: page })).statusCode).toBe(403);
    expect((await settings({ ...other, origin: page }, "PATCH")).statusCode).toBe(403);
    expect((await settings(other, "PATCH")).statusCode).toBe(403);
    const upload = await app.inject({
      method: "POST",
      url: `/v1/nests/${home.nests[0]!.id}/uploads`,
      headers: {
        ...other,
        origin: page,
        "sec-fetch-site": "same-site",
        "content-type": "multipart/form-data; boundary=x",
      },
      payload:
        '--x\r\nContent-Disposition: form-data; name="folder"\r\n\r\ninbox\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="planted.txt"\r\n\r\nhi\r\n--x--\r\n',
    });
    expect(upload.statusCode).toBe(403);
  });

  it("is refused at any other address", async () => {
    const [, token] = local.split("=");
    const tunnel = await cookieAt(`https://${TUNNEL}`);
    const [tunnelName, tunnelToken] = tunnel.split("=");
    const [localName] = local.split("=");
    expect((await settings({ host: TUNNEL, cookie: local })).statusCode).toBe(401);
    expect((await settings({ host: TUNNEL, cookie: `${tunnelName}=${token}` })).statusCode).toBe(
      401,
    );
    expect((await settings({ host: LOCAL, cookie: tunnel })).statusCode).toBe(401);
    expect(
      (await settings({ host: LOCAL, cookie: `${localName}=${tunnelToken}` })).statusCode,
    ).toBe(401);
    expect((await settings({ host: TUNNEL, cookie: tunnel })).statusCode).toBe(200);
  });

  it("on a plain HTTP name, lets a read through and refuses a change without Origin", async () => {
    const origin = `http://${PLAIN}`;
    const cookie = await cookieAt(origin);
    expect((await settings({ host: PLAIN, cookie })).statusCode).toBe(200);
    expect((await settings({ host: PLAIN, cookie }, "PATCH")).statusCode).toBe(403);
    expect((await settings({ host: PLAIN, cookie, origin }, "PATCH")).statusCode).toBe(200);
    const page = "http://nido.tail.example:9999";
    expect((await settings({ host: PLAIN, cookie, origin: page })).statusCode).toBe(403);
    expect((await settings({ host: PLAIN, cookie, origin: page }, "PATCH")).statusCode).toBe(403);
  });
});

describe("the key for Nido's own programs", () => {
  it("answers challenges only for loopback hosts without exposing the key", async () => {
    const challenge = "c".repeat(43);
    const ask = (host: string, text = challenge) =>
      app.inject({ url: `/v1/health?challenge=${text}`, headers: { host } });
    expect((await ask(LOCAL)).json<object>()).toEqual({
      status: "ok",
      proof: await proveProgramKey(accessFolder, challenge),
    });
    expect((await ask(TUNNEL)).json<object>()).toEqual({ status: "ok" });
    expect((await ask(LOCAL, "short")).statusCode).toBe(400);
  });

  it("works only on this computer, and never for a page", async () => {
    const authorization = `Bearer ${await readProgramKey(accessFolder)}`;
    expect((await settings({ host: LOCAL, authorization })).statusCode).toBe(200);
    expect((await settings({ host: TUNNEL, authorization })).statusCode).toBe(401);
    expect((await settings({ host: LOCAL, authorization, origin: LOCAL_ORIGIN })).statusCode).toBe(
      401,
    );
  });
});

it("stops live updates when their session ends or their API key changes", async () => {
  const address = await listening();
  const open = async (path: string, cookie: string) => openWith(path, { cookie });
  const openWith = async (path: string, headers: Record<string, string>) => {
    const answer = await fetch(`${address}${path}`, { headers });
    expect(answer.status).toBe(200);
    const reader = answer.body!.getReader();
    await reader.read();
    const ended = (async () => {
      while (!(await reader.read()).done);
    })().catch(() => undefined);
    return { reader, ended: ended.then(() => "ended") };
  };
  const events = `/v1/nests/${home.nests[0]!.id}/events`;
  const gone = await cookieAt(address);
  const streams = [await open(events, gone), await open("/v1/settings/events", gone)];
  const path = join(accessFolder, "access.json");
  const state = JSON.parse(await readFile(path, "utf8"));
  state.sessions.pop();
  await writeFile(path, JSON.stringify(state), { mode: 0o600 });
  const other = await open(events, await cookieAt(address));
  expect(await Promise.all(streams.map(({ ended }) => ended))).toEqual(["ended", "ended"]);
  expect(await Promise.race([other.ended, Bun.sleep(400).then(() => "open")])).toBe("open");

  const authorization = `Bearer ${await readProgramKey(accessFolder)}`;
  const program = await openWith(events, { authorization });
  expect(await Promise.race([program.ended, Bun.sleep(400).then(() => "open")])).toBe("open");
  await rm(join(accessFolder, "api-key"));
  expect(await program.ended).toBe("ended");
  await other.reader.cancel();
});

it("skips tracking requests canceled during the sign-in check", async () => {
  const left = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  const signedInIds = mock(async () => new Set<string>());
  const api = Fastify();
  const access = {
    isProgramKey: async () => {
      asked.resolve();
      await left.promise;
      return true;
    },
    signedInIds,
  } as unknown as Access;
  const endSignedOut = requireSender(api, access);
  const handled = Promise.withResolvers<void>();
  api.get("/v1/x", async () => {
    handled.resolve();
    return {};
  });
  const address = await api.listen({ host: "127.0.0.1", port: 0 });
  const leaving = new AbortController();
  const answer = fetch(`${address}/v1/x`, {
    headers: { authorization: "Bearer key" },
    signal: leaving.signal,
  }).catch(() => undefined);
  await asked.promise;
  leaving.abort();
  await answer;
  await Bun.sleep(50);
  left.resolve();
  await handled.promise;
  await endSignedOut();
  expect(signedInIds).not.toHaveBeenCalled();
  await api.close();
});

it("answers a sign-out even when the regular check runs before it finishes", async () => {
  let signedIn = true;
  const api = Fastify();
  const access = {
    isProgramKey: async () => signedIn,
    signedInIds: async () => new Set<string>(),
    signOut: async () => {
      signedIn = false;
      await endSignedOut();
      // Give a closed response time to fail.
      await Bun.sleep(20);
      return true;
    },
  } as unknown as Access;
  const endSignedOut = requireSender(api, access);
  await registerDevicesRoutes(api, access, endSignedOut);
  const answer = await api.inject({
    method: "DELETE",
    url: "/v1/devices/one",
    headers: { host: LOCAL, authorization: "Bearer key" },
  });
  expect(answer.statusCode).toBe(200);
  await api.close();
});

describe("Devices", () => {
  const own = (cookie: string) => ({ host: LOCAL, cookie, origin: LOCAL_ORIGIN });
  const ask = (cookie: string, method: "GET" | "POST" | "DELETE", url: string) =>
    app.inject({ method, url, headers: own(cookie) });
  const devices = async (cookie: string): Promise<Device[]> =>
    (await ask(cookie, "GET", "/v1/devices")).json().devices;
  const setSignOutAfter = (cookie: string, value: string) =>
    app.inject({
      method: "PATCH",
      url: "/v1/settings",
      headers: own(cookie),
      payload: { set: { "devices.signOutAfter": value } },
    });

  it("lists the browser that asks first, with no secret in the answer", async () => {
    await cookieAt(LOCAL_ORIGIN);
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const answer = await ask(cookie, "GET", "/v1/devices");
    const list: Device[] = answer.json().devices;
    expect(list.map(({ current }) => current).indexOf(true)).toBe(0);
    expect(list.filter(({ current }) => current)).toHaveLength(1);
    expect(Object.keys(list[0]!).sort()).toEqual(["browser", "current", "id", "lastUsedAt"]);
  });

  it("signs another browser out, and it's refused at its next request", async () => {
    const other = await cookieAt(LOCAL_ORIGIN);
    const [{ id }] = (await devices(other)) as [Device];
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const answer = await ask(cookie, "DELETE", `/v1/devices/${id}`);
    expect(answer.statusCode).toBe(200);
    expect(answer.headers["set-cookie"]).toBe(undefined);
    expect((await ask(other, "GET", "/v1/devices")).statusCode).toBe(401);
    expect((await ask(cookie, "GET", "/v1/devices")).statusCode).toBe(200);
  });

  it("clears the cookie of a browser that signs itself out", async () => {
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const [{ id }] = (await devices(cookie)) as [Device];
    const answer = await ask(cookie, "DELETE", `/v1/devices/${id}`);
    expect(answer.statusCode).toBe(200);
    expect(String(answer.headers["set-cookie"])).toStartWith(`${cookie.split("=")[0]}=;`);
    expect(String(answer.headers["set-cookie"])).toContain("Max-Age=0");
    expect((await ask(cookie, "GET", "/v1/devices")).statusCode).toBe(401);
  });

  it("cuts off the open streams of a browser that was signed out, and no others", async () => {
    const address = await listening();
    const host = new URL(address).host;
    const open = async () => {
      const cookie = await cookieAt(address);
      const answer = await fetch(`${address}/v1/settings/events`, { headers: { cookie } });
      const reader = answer.body!.getReader();
      await reader.read();
      return { cookie, reader };
    };
    const first = await open();
    const second = await open();
    const headers = { host, cookie: first.cookie, origin: address };
    const list = (await app.inject({ url: "/v1/devices", headers })).json().devices as Device[];
    await app.inject({
      method: "DELETE",
      url: `/v1/devices/${list.find(({ current }) => current)!.id}`,
      headers: { ...headers, cookie: second.cookie },
    });
    const ended = async () => {
      while (!(await first.reader.read()).done);
    };
    await ended().catch(() => undefined);
    const still = await Promise.race([
      second.reader.read().then(({ done }) => (done ? "ended" : "open")),
      Bun.sleep(200).then(() => "open"),
    ]);
    expect(still).toBe("open");
    await second.reader.cancel();
  });

  it("returns a sign-in link and code and identifies the browser that used the code", async () => {
    const cookie = await cookieAt(TUNNEL_ORIGIN);
    const headers = { host: new URL(TUNNEL_ORIGIN).host, cookie, origin: TUNNEL_ORIGIN };
    const made = await app.inject({ method: "POST", url: "/v1/devices/codes", headers });
    expect(made.headers["cache-control"]).toBe("no-store");
    const { id, code, link, expiresInMs } = made.json() as NewDeviceCode;
    expect(link).toStartWith(`${TUNNEL_ORIGIN}/signin#`);
    expect(expiresInMs).toBeGreaterThan(9 * 60_000);
    const status = async () =>
      (await app.inject({ url: `/v1/devices/codes/${id}`, headers })).json();
    expect(await status()).toEqual({ status: "waiting", codeWorks: true });
    expect((await signIn({ code })).statusCode).toBe(200);
    expect(await status()).toMatchObject({ status: "used", browser: expect.any(String) });
    expect((await signIn({ link: link!.split("#")[1]! })).statusCode).toBe(401);
  });

  it("returns a working code without a link on loopback", async () => {
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const { code, link } = (await ask(cookie, "POST", "/v1/devices/codes")).json() as NewDeviceCode;
    expect(link).toBe(null);
    expect((await signIn({ code })).statusCode).toBe(200);
  });

  it("rejects code requests made with the API key without changing access data", async () => {
    const authorization = `Bearer ${await readProgramKey(accessFolder)}`;
    const read = () => readFile(join(accessFolder, "access.json"), "utf8");
    const before = await read();
    const answer = await app.inject({
      method: "POST",
      url: "/v1/devices/codes",
      headers: { host: LOCAL, authorization },
    });
    expect(answer.statusCode).toBe(403);
    expect(answer.json<unknown>()).toEqual({
      error: { code: "other-sender", message: "Request refused." },
    });
    expect(await read()).toBe(before);
  });

  it("ends a code that was canceled", async () => {
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const { id, code } = (await ask(cookie, "POST", "/v1/devices/codes")).json() as NewDeviceCode;
    await ask(cookie, "DELETE", `/v1/devices/codes/${id}`);
    expect((await signIn({ code }, { "x-forwarded-for": "203.0.113.90" })).statusCode).toBe(401);
  });

  it("applies Automatic sign-out before the save is answered", async () => {
    const cookie = await cookieAt(LOCAL_ORIGIN);
    const old = await cookieAt(LOCAL_ORIGIN);
    const oldId = (await devices(old))[0]!.id;
    expect((await setSignOutAfter(cookie, "never")).statusCode).toBe(200);
    const read = async () => JSON.parse(await readFile(join(accessFolder, "access.json"), "utf8"));
    expect((await read()).unusedLimitMs).toBe(null);
    expect((await setSignOutAfter(cookie, "7-days")).statusCode).toBe(200);
    const state = await read();
    expect(state.unusedLimitMs).toBe(7 * 24 * 60 * 60_000);
    expect(state.sessions.map(({ id }: Device) => id)).toContain(oldId);
    expect((await ask(cookie, "GET", "/v1/devices")).statusCode).toBe(200);
  });
});

describe("Connected apps", () => {
  const programHeaders = async () => ({
    host: LOCAL,
    authorization: `Bearer ${await readProgramKey(accessFolder)}`,
  });
  const apps = async (headers: Record<string, string>): Promise<ConnectedApp[]> =>
    (await app.inject({ url: "/v1/apps", headers })).json().apps;

  it("lists an app once it has called Nido, and removes it", async () => {
    const own = { host: LOCAL, origin: LOCAL_ORIGIN, cookie: await cookieAt(LOCAL_ORIGIN) };
    expect(await apps(own)).toEqual([]);
    await openConnectedApps(accessFolder).useLocalApp("claude-code");
    const [listed] = await apps(own);
    expect(listed).toEqual({
      id: expect.any(String),
      name: "Claude Code",
      runsIn: "local",
      connectedAt: expect.any(Number),
      lastUsedAt: expect.any(Number),
      changes: "off",
    });
    for (let time = 0; time < 2; time += 1) {
      const removed = await app.inject({
        method: "DELETE",
        url: `/v1/apps/${listed!.id}`,
        headers: own,
      });
      expect(removed.statusCode).toBe(200);
      expect(await apps(own)).toEqual([]);
    }
  });

  it("lets only a signed-in browser allow changes, from Nido's own page", async () => {
    const own = { host: LOCAL, origin: LOCAL_ORIGIN, cookie: await cookieAt(LOCAL_ORIGIN) };
    const program = await programHeaders();
    const session = openConnectedApps(accessFolder);
    const { id } = await session.useLocalApp("claude-code");
    const set = (headers: Record<string, string>, allowed: boolean, appId = id) =>
      app.inject({
        method: "PATCH",
        url: `/v1/apps/${appId}`,
        headers,
        payload: { allowed },
      });
    const mayEdit = () => session.mayChange(id, { rights: ["edit"] });

    const byProgram = await set(program, true);
    expect(byProgram.statusCode).toBe(403);
    expect(byProgram.json().error.code).toBe("other-sender");
    expect((await set({ ...own, origin: "https://example.com" }, true)).statusCode).toBe(403);
    expect(await mayEdit()).toBe(false);

    expect((await set(own, true)).json()).toMatchObject({ id, changes: "allowed" });
    expect(await mayEdit()).toBe(true);
    expect((await set(program, false)).json()).toMatchObject({ id, changes: "off" });
    expect(await mayEdit()).toBe(false);
    expect((await set(own, true, "gone")).statusCode).toBe(404);
  });

  it("shows an app's request to anyone signed in, and takes a browser's answer", async () => {
    const own = { host: LOCAL, origin: LOCAL_ORIGIN, cookie: await cookieAt(LOCAL_ORIGIN) };
    const program = await programHeaders();
    const session = openConnectedApps(accessFolder);
    const { id } = await session.useLocalApp("claude-code");
    const asked = await session.askForChanges(id, []);
    if (asked.status !== "asked") throw new Error(asked.status);
    const url = `/v1/apps/requests/${new URL(asked.link).pathname.split("/").at(-1)}`;
    const answer = (headers: Record<string, string>, allowed: boolean) =>
      app.inject({ method: "POST", url, headers, payload: { allowed } });

    expect((await app.inject({ url, headers: { host: LOCAL } })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: program })).json()).toMatchObject({
      status: "waiting",
      app: "Claude Code",
    });
    expect(await apps(own)).toMatchObject([{ id, changes: "asking" }]);
    expect((await answer(program, true)).statusCode).toBe(403);
    expect((await answer(program, false)).statusCode).toBe(403);
    expect(await apps(own)).toMatchObject([{ changes: "asking" }]);

    expect((await answer(own, true)).json()).toMatchObject({
      status: "allowed",
      app: "Claude Code",
    });
    expect(await apps(own)).toMatchObject([{ changes: "allowed" }]);
    expect((await answer(own, false)).json().status).toBe("allowed");
    await session.remove(id, "settings");
  });

  it("applies Automatic removal before the save is answered", async () => {
    const headers = await programHeaders();
    const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60_000;
    await openConnectedApps(accessFolder, { now: () => eightDaysAgo }).useLocalApp("claude-code");
    expect(await apps(headers)).toHaveLength(1);
    const saved = await app.inject({
      method: "PATCH",
      url: "/v1/settings",
      headers,
      payload: { set: { "connectedApps.removeAfter": "7-days" } },
    });
    expect(saved.statusCode).toBe(200);
    expect(await apps(headers)).toEqual([]);
  });
});
