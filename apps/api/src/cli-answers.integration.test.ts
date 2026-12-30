import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DiscoveryEntry, NameSearchResult } from "@nido/core";
import { buildSampleHome, temporaryLocatorEnv, useTemporaryHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

const CLI = fileURLToPath(new URL("../../cli/src/index.ts", import.meta.url));

let dir = "";
let nestId = "";
let nestPath = "";
let env: Record<string, string> = {};
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-cli-"));
  const { homePath, nests } = await buildSampleHome(join(dir, "sample"), { variant: "demo" });
  nestId = nests[0]!.id;
  nestPath = nests[0]!.path;
  env = await useTemporaryHome(temporaryLocatorEnv(join(dir, "config")), homePath);
  app = await createSignedInApp({ homePath });
}, 30_000);

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

async function rows(...args: string[]): Promise<string[][]> {
  const child = Bun.spawn([process.execPath, CLI, ...args, "--icons", "ascii"], {
    cwd: nestPath,
    env: { ...process.env, ...env, NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect({ code: await child.exited, err }).toEqual({ code: 0, err: "" });
  const lines = out.trim().split(/\r?\n/);
  return lines.map((line) => line.split(/\s{2,}/));
}

const get = async (route: string) =>
  (await app.inject({ method: "GET", url: `/v1/nests/${nestId}/${route}` })).json();

test("the list route and nido list return the same names", async () => {
  const { entries }: { entries: DiscoveryEntry[] } = await get("content/list?path=resources");
  const listed = await rows("list", "resources");
  expect(entries.length).toBeGreaterThan(5);
  // Compare names in any order because only the CLI uses the sort setting.
  expect(listed.map((columns) => columns[1]).sort()).toEqual(
    entries.map(({ name }) => name).sort(),
  );
}, 30_000);

test("the search route and nido find return the same paths in the same order", async () => {
  const { items }: NameSearchResult = await get("items/search?name=notes");
  const found = await rows("find", "notes");
  expect(items.length).toBeGreaterThan(3);
  expect(found.map((columns) => columns[2])).toEqual(items.map(({ path }) => path));
}, 30_000);
