import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { settingsFilePath, updateSettings, type SettingsSnapshot } from "@nido/core";
import { buildSampleHome } from "@nido/core/testing";
import type { FastifyInstance } from "fastify";
import { createSignedInApp } from "./testing/signed-in-app.js";
import { listenLocally, openEventStream } from "./testing/event-stream.js";

let dir = "";
let homePath = "";
let app: FastifyInstance;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "nido-api-settings-"));
  ({ homePath } = await buildSampleHome(dir, { variant: "demo" }));
  // The CLI shows dotfiles; the Web app keeps the shared default.
  await updateSettings(homePath, { set: { "files.hideDotfiles": false }, client: "cli" });
  app = await createSignedInApp({ homePath });
});

afterEach(async () => {
  await app.close();
  await rm(dir, { recursive: true, force: true });
});

const get = (query: string, headers: Record<string, string> = {}) =>
  app.inject({ method: "GET", url: `/v1/settings${query}`, headers });

const patch = (body: object) => app.inject({ method: "PATCH", url: "/v1/settings", payload: body });

describe("settings per client", () => {
  test("resolves the snapshot for the client asked for, else the shared values", async () => {
    const cliResponse = await get("?client=cli");
    expect(cliResponse.body).not.toContain(dir);
    const cli: SettingsSnapshot = cliResponse.json();
    expect(cli).toMatchObject({
      client: "cli",
      values: { "files.hideDotfiles": false },
      sources: { "files.hideDotfiles": "client" },
    });
    const web: SettingsSnapshot = (await get("?client=web")).json();
    expect(web).toMatchObject({ client: "web", values: { "files.hideDotfiles": true } });
    const shared = await get("");
    expect(shared.json()).toMatchObject({ client: null, values: { "files.hideDotfiles": true } });
    expect(shared.body).not.toContain(dir);
  });

  test("saves in the client's block and answers with that client's snapshot", async () => {
    const saved = await patch({ set: { "files.hideGitIgnored": true }, client: "web" });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain(dir);
    expect(saved.json()).toMatchObject({
      client: "web",
      values: { "files.hideGitIgnored": true },
      sources: { "files.hideGitIgnored": "client" },
    });
    expect((await get("")).json()).toMatchObject({ values: { "files.hideGitIgnored": false } });
  });

  // The Settings window saves the Files settings this way.
  test("saves the Web's hidden-files settings in its own block of settings.json", async () => {
    const saved = await patch({
      set: {
        "files.hideDotfiles": false,
        "files.hideGitIgnored": true,
        "files.hide": ["**/*.log"],
      },
      client: "web",
    });
    expect(saved.statusCode).toBe(200);
    const file = JSON.parse(await readFile(settingsFilePath(homePath), "utf8"));
    expect(file).toEqual({
      "[cli]": { "files.hideDotfiles": false },
      "[web]": {
        "files.hideDotfiles": false,
        "files.hideGitIgnored": true,
        "files.hide": ["**/*.log"],
      },
    });
    expect((await get("?client=web")).json()).toMatchObject({
      values: {
        "files.hideDotfiles": false,
        "files.hideGitIgnored": true,
        "files.hide": ["**/*.log"],
      },
    });
  });

  // The Settings window's Editor page sends its limits as the Web, but they're shared.
  test("saves the Source mode limits as shared values, also when the Web sends them", async () => {
    const saved = await patch({
      set: { "source.warnAboveMB": 2.5, "source.downloadOnlyAboveMB": 80 },
      client: "web",
    });
    expect(saved.statusCode).toBe(200);
    const file = JSON.parse(await readFile(settingsFilePath(homePath), "utf8"));
    expect(file).toEqual({
      "[cli]": { "files.hideDotfiles": false },
      "source.warnAboveMB": 2.5,
      "source.downloadOnlyAboveMB": 80,
    });
    expect((await get("?client=cli")).json()).toMatchObject({
      values: { "source.warnAboveMB": 2.5, "source.downloadOnlyAboveMB": 80 },
    });
  });

  // The Settings window's Explorer and Pages pages send their sort orders and the Page limit as the Web.
  test("saves both sort orders and the Page limit as shared values, also when the Web sends them", async () => {
    const explorer = { by: "size", direction: "descending", folders: "mixed" };
    const pages = { by: "modified", direction: "ascending" };
    const saved = await patch({
      set: {
        "explorer.sortOrder": explorer,
        "pages.sortOrder": pages,
        "pages.warnAboveBlocks": 200,
      },
      client: "web",
    });
    expect(saved.statusCode).toBe(200);
    const file = JSON.parse(await readFile(settingsFilePath(homePath), "utf8"));
    expect(file).toMatchObject({
      "explorer.sortOrder": explorer,
      "pages.sortOrder": pages,
      "pages.warnAboveBlocks": 200,
    });
    expect(file["[web]"]).toBeUndefined();
    expect((await get("?client=cli")).json()).toMatchObject({
      values: { "explorer.sortOrder": explorer, "pages.sortOrder": pages },
    });
  });

  // Contents mode's layout toggle saves one folder's layout; Reset selections removes them all.
  test("saves and removes one folder's layout, keeping the other folders'", async () => {
    const a = "01900000-0000-7000-8000-00000000000a";
    const b = "01900000-0000-7000-8000-00000000000b";
    for (const [id, layout] of [
      [a, "list"],
      [b, "grid"],
    ] as const) {
      expect((await patch({ folderLayout: { id, layout }, client: "web" })).statusCode).toBe(200);
    }
    expect((await get("?client=web")).json()).toMatchObject({
      values: { "contents.layout": "grid", "contents.folderLayouts": { [a]: "list", [b]: "grid" } },
    });
    await patch({ folderLayout: { id: a, layout: null }, client: "web" });
    expect((await get("?client=web")).json().values["contents.folderLayouts"]).toEqual({
      [b]: "grid",
    });
    await patch({ unset: ["contents.folderLayouts"], client: "web" });
    expect((await get("?client=web")).json().values["contents.folderLayouts"]).toEqual({});
  });

  test("saves and removes one page's property layout, keeping the other pages'", async () => {
    const a = "01900000-0000-7000-8000-00000000000a";
    const b = "01900000-0000-7000-8000-00000000000b";
    const own = async () => (await get("?client=web")).json().values["pages.ownPropertyLayouts"];
    await patch({ propertyLayout: { id: a, layout: "compact" }, client: "web" });
    await patch({ propertyLayout: { id: b, layout: "hidden" }, client: "web" });
    expect(await own()).toEqual({ [a]: "compact", [b]: "hidden" });
    await patch({ propertyLayout: { id: a, layout: null }, client: "web" });
    expect(await own()).toEqual({ [b]: "hidden" });
  });

  test("refuses a size limit the schema doesn't allow, and says why", async () => {
    const refused = await patch({ set: { "source.warnAboveMB": 0 }, client: "web" });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ error: { message: expect.any(String) } });
    expect(refused.body).not.toContain(dir);
  });

  test("refuses a crossed pair of Source mode limits and saves nothing", async () => {
    const before = await readFile(settingsFilePath(homePath), "utf8");
    const lower = await patch({ set: { "source.downloadOnlyAboveMB": 4 }, client: "web" });
    expect(lower.statusCode).toBe(400);
    expect(lower.json()).toMatchObject({
      error: {
        code: "invalid-edit",
        message: "Unable to set source.downloadOnlyAboveMB lower than the warning limit (5 MB).",
      },
    });
    const higher = await patch({ set: { "source.warnAboveMB": 60 } });
    expect(higher.statusCode).toBe(400);
    expect(higher.json()).toMatchObject({
      error: {
        message: "Unable to set source.warnAboveMB higher than the Download-only limit (50 MB).",
      },
    });
    expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(before);
  });

  test("refuses an unknown client", async () => {
    for (const response of [await get("?client=phone"), await get("/events?client=phone")]) {
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "invalid-request" } });
    }
    const saved = await patch({ set: { "files.hideDotfiles": true }, client: "phone" });
    expect(saved.statusCode).toBe(400);
    expect(saved.json()).toMatchObject({ error: { code: "invalid-edit" } });
  });

  test("streams snapshots resolved for the client", async () => {
    const stream = await openEventStream(
      `${await listenLocally(app)}/v1/settings/events?client=cli`,
    );

    expect(await stream.readUntil('"client":"cli"')).toContain('"files.hideDotfiles":false');
    await updateSettings(homePath, { set: { "files.hideDotfiles": true }, client: "cli" });
    const received = await stream.readUntil('"files.hideDotfiles":true');
    expect(received).toContain('"client":"cli"');
    expect(received).not.toContain(dir);
    // `afterEach` closes the app, which ends this open stream.
  });

  test("refuses a host that isn't local", async () => {
    const response = await get("?client=web", { host: "evil.example" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: "forbidden-host" } });
  });
});
