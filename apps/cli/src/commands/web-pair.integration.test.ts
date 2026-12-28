import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessStateFolder, createPairing, openAccess, proveProgramKey } from "@nido/core";
import { temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import { configureCliColor } from "../ui/style.js";
import { noBrowserLine, runWebPair, type WebPairDeps, type WebPairOptions } from "./web-pair.js";

const LINK = /^(.+)\/signin#([\w-]{43})$/;

let base: string;
let home: string;
let env: Record<string, string>;
let folder: string;

beforeEach(async () => {
  configureCliColor("never");
  base = await mkdtemp(join(tmpdir(), "nido-web-pair-"));
  home = join(base, "home");
  await mkdir(join(home, ".nido"), { recursive: true });
  await writeFile(join(home, ".nido", "home.json"), '{"version":1,"nests":[]}\n');
  env = await useTemporaryHome(temporaryLocatorEnv(join(base, "state")), home);
  folder = accessStateFolder(home, { env })!;
});
afterEach(() => rm(base, { recursive: true, force: true }));

/** Simulate a Web app that uses this sign-in folder. */
const reads =
  (folder: string): WebPairDeps["askNido"] =>
  async (_port, challenge) => ({ proof: await proveProgramKey(folder, challenge) });

async function pair(options: WebPairOptions = {}, overrides: Partial<WebPairDeps> = {}) {
  const result = { out: [] as string[], err: [] as string[], exitCode: 0 };
  await runWebPair(options, {
    env,
    copy: async () => ({ folder: "/opt/nido/abc", installed: true }),
    isTerminal: true,
    callerId: process.getuid?.() ?? null,
    trustedHosts: () => [],
    askNido: reads(folder),
    // Keep the link first unless the test needs the QR code.
    columns: 20,
    print: (line) => result.out.push(line),
    printError: (line) => result.err.push(line),
    setExitCode: (code) => {
      result.exitCode = code;
    },
    ...overrides,
  });
  return result;
}

const linkIn = (out: string[]) => {
  const [, address, link] = LINK.exec(out[1] ?? "") ?? [];
  return { address, link: link ?? "" };
};

async function signIn(link: string, origin: string) {
  const access = await openAccess(folder);
  const host = new URL(origin).host;
  return access.signIn({ proof: { link }, visitor: "test", browser: "Test", origin, host });
}

describe("nido web pair", () => {
  test("prints a link and a code that sign in one browser", async () => {
    const { out, err, exitCode } = await pair();
    expect({ err, exitCode }).toEqual({ err: [], exitCode: 0 });
    expect(out).toEqual([
      "Open the link below",
      expect.stringMatching(LINK),
      "",
      "Enter this code if prompted",
      expect.stringMatching(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/),
      "",
      "One-time use. Expires in 10 minutes.",
    ]);
    const { address, link } = linkIn(out);
    expect(address).toBe("http://127.0.0.1:6436");
    const saved = await readFile(join(folder, "access.json"), "utf8");
    expect(saved).not.toContain(link);
    expect(saved).not.toContain(out[4]!);
    expect(await noBrowserLine(home, env)).toBe(
      "No browser is signed in. Run `nido web pair` to add one.",
    );
    expect((await signIn(link, address!)).status).toBe("signed-in");
    expect(await noBrowserLine(home, env)).toBe(null);
  });

  test("draws the QR code above the link when the window is wide enough", async () => {
    const { out } = await pair({}, { columns: 80 });
    expect(out[0]).toBe("");
    expect(out[1]).toContain("█");
    expect(out[2]).toBe("");
    expect(out[3]).toBe("Scan the QR code or open the link below");
    expect(out[4]).toMatch(LINK);
  });

  test("uses the address other devices reach, and the last one signed in there", async () => {
    const trustedHosts = () => [".tunnel.example", "nido.example.com"];
    expect(linkIn((await pair({}, { trustedHosts })).out).address).toBe("https://nido.example.com");
    const { link } = await createPairing(folder);
    await signIn(link, "http://me.tunnel.example:8443");
    expect(linkIn((await pair({}, { trustedHosts })).out).address).toBe(
      "http://me.tunnel.example:8443",
    );
    // Not one that isn't trusted anymore.
    expect(linkIn((await pair()).out).address).toBe("http://127.0.0.1:6436");
  });

  test("skips a Web app with a different key and honors --port", async () => {
    const copy = async () => ({ folder: "/checkout", installed: false });
    // The Web app on port 6441 serves another Home.
    const askNido: WebPairDeps["askNido"] = async (port, challenge) => {
      if (port === 6441) return { proof: "another key's" };
      return port === 6442 || port === 7001 ? reads(folder)(port, challenge) : null;
    };
    const found = await pair({}, { copy, askNido });
    expect(linkIn(found.out).address).toBe("http://127.0.0.1:6442");
    const given = await pair(
      { port: "7001" },
      { copy, askNido, trustedHosts: () => ["nido.example.com"] },
    );
    expect(linkIn(given.out).address).toBe("http://127.0.0.1:7001");
  });

  test("creates no pairing if the terminal, owner, port, or key check fails", async () => {
    const refused = [
      await pair({}, { isTerminal: false }),
      ...(process.platform === "win32" ? [] : [await pair({}, { callerId: 424242 })]),
      await pair({}, { askNido: async () => null }),
      await pair({}, { askNido: async () => ({ proof: null }) }),
      await pair({}, { askNido: reads(join(base, "other")) }),
      await pair({ port: "abc" }),
    ];
    for (const { out, err, exitCode } of refused) {
      expect({ out, lines: err.length, exitCode }).toEqual({ out: [], lines: 1, exitCode: 1 });
    }
    expect(await readFile(join(folder, "access.json"), "utf8").catch(() => null)).toBe(null);
  });
});
