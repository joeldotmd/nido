import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestSummary } from "@nido/core";
import { buildSampleHome, type SampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";

let dir = "";
let home: SampleHome;
let app: FastifyInstance;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-nests-"));
  home = await buildSampleHome(dir, { variant: "full" });
  app = await createSignedInApp({ homePath: home.homePath });
});

afterAll(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url, headers });

describe("GET /v1/nests", () => {
  test("lists every Nest with its name, icon, purpose and folder, no other absolute path", async () => {
    const response = await get("/v1/nests");
    expect(response.statusCode).toBe(200);
    const { nests }: { nests: NestSummary[] } = response.json();
    expect(nests.map(({ slug, displayName, purpose }) => ({ slug, displayName, purpose }))).toEqual(
      [
        { slug: "personal", displayName: "Personal", purpose: "personal" },
        { slug: "work", displayName: "Work", purpose: "work" },
      ],
    );
    expect(nests.map((nest) => nest.rootPath)).toEqual(home.nests.map((nest) => nest.path));
    const withoutFolders = nests.map(({ rootPath: _, ...rest }) => rest);
    expect(JSON.stringify(withoutFolders)).not.toContain(dir);
  });

  test("gives one Nest's details, and 404 for a Nest that isn't registered", async () => {
    const work = home.nests[1]!;
    const response = await get(`/v1/nests/${work.id}`);
    expect(response.statusCode).toBe(200);
    const details: NestSummary = response.json();
    expect(details).toEqual({
      id: work.id,
      slug: "work",
      displayName: "Work",
      rootPath: work.path,
      icon: null,
      purpose: "work",
      status: "ok",
    });

    const missing = await get("/v1/nests/no-such-nest");
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: "nest-not-found" } });
  });

  test("refuses a host that isn't local", async () => {
    const response = await get(`/v1/nests/${home.nests[0]!.id}`, { host: "evil.example" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});
