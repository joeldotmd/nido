import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessPlaces } from "./access-places.js";
import { openConnectedApps } from "./connected-apps.js";
import { readProgramKey } from "./program-key.js";

const DAY_MS = 24 * 60 * 60_000;
const testModes = process.platform === "win32" ? it.skip : it;

let base: string;
let folder: string;
let time: number;
const open = () => openConnectedApps(folder, { now: () => time });
const names = async () => (await open().list()).map(({ name }) => name);

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "nido-apps-"));
  folder = join(base, "access");
  time = Date.parse("2030-01-01T00:00:00Z");
});
afterEach(() => rm(base, { recursive: true, force: true }));

const recorded = async () =>
  (await readFile(accessPlaces(folder).record, "utf8"))
    .trim()
    .split("\n")
    .map((line): { event: string } => JSON.parse(line));

describe("an app's first call", () => {
  it("lists the app with read access, newest first", async () => {
    await open().useLocalApp("claude-code");
    time += 1000;
    await open().useLocalApp("codex-mcp-client");
    const [codex, claude] = await open().list();
    expect(codex).toMatchObject({ name: "Codex", word: "codex" });
    expect(claude).toMatchObject({
      name: "Claude Code",
      word: "claude-code",
      runsIn: "local",
      rights: ["read"],
      connectedAt: time - 1000,
      lastUsedAt: time - 1000,
    });
    expect((await recorded()).map(({ event }) => event)).toEqual([
      "app-connected",
      "app-connected",
    ]);
  });

  it("keeps one entry per app when several sessions start at once", async () => {
    await Promise.all(
      ["claude-code", "codex-mcp-client", "claude-code", "claude-code"].map((name) =>
        open().useLocalApp(name),
      ),
    );
    expect((await names()).sort()).toEqual(["Claude Code", "Codex"]);
  });

  it("gives two apps with different names different words", async () => {
    await open().useLocalApp("My App");
    await open().useLocalApp("my-app");
    expect((await open().list()).map(({ word }) => word).sort()).toEqual(["my-app", "my-app-2"]);
  });
});

describe("the last use", () => {
  it("is saved at most once a minute", async () => {
    const apps = open();
    await apps.useLocalApp("claude-code");
    const before = (await stat(accessPlaces(folder).connections)).ino;
    time += 59_000;
    await apps.useLocalApp("claude-code");
    expect((await stat(accessPlaces(folder).connections)).ino).toBe(before);
    time += 1000;
    await apps.useLocalApp("claude-code");
    expect((await open().list())[0]?.lastUsedAt).toBe(time);
  });

  it("removes an app after 30 days without use", async () => {
    await open().useLocalApp("claude-code");
    time += 30 * DAY_MS - 1;
    expect(await names()).toEqual(["Claude Code"]);
    time += 1;
    expect(await names()).toEqual([]);
    await open().useLocalApp("claude-code");
    expect((await open().list())[0]?.connectedAt).toBe(time);
    expect(await recorded()).toContainEqual(
      expect.objectContaining({ event: "app-removed", from: "unused" }),
    );
  });

  it("follows a changed limit, and never brings an app back with a longer one", async () => {
    await open().useLocalApp("claude-code");
    time += 8 * DAY_MS;
    await open().useLocalApp("codex-mcp-client");
    await open().setUnusedLimit(7);
    expect(await names()).toEqual(["Codex"]);
    await open().setUnusedLimit(null);
    time += 1000 * DAY_MS;
    expect(await names()).toEqual(["Codex"]);
  });

  it("keeps the chosen limit when the file is replaced", async () => {
    const apps = open();
    await apps.setUnusedLimit(null);
    await rm(accessPlaces(folder).connections);
    await open().useLocalApp("claude-code");
    await apps.list();
    time += 1000 * DAY_MS;
    expect(await names()).toEqual(["Claude Code"]);
  });
});

describe("removing an app", () => {
  it("takes it off the list until its next call, in a session that is still open too", async () => {
    const session = open();
    const { id } = await session.useLocalApp("claude-code");
    expect(await open().remove(id, "settings")).toMatchObject({ name: "Claude Code" });
    expect(await open().remove(id, "settings")).toBeNull();
    expect(await names()).toEqual([]);
    expect((await session.useLocalApp("claude-code")).id).not.toBe(id);
    expect(await names()).toEqual(["Claude Code"]);
  });
});

describe("a list that can't be trusted", () => {
  it("counts as empty when it's broken, and is replaced on the next call", async () => {
    await open().useLocalApp("claude-code");
    await writeFile(accessPlaces(folder).connections, "{");
    expect(await names()).toEqual([]);
    await open().useLocalApp("codex-mcp-client");
    expect(await names()).toEqual(["Codex"]);
    expect(await recorded()).toContainEqual(
      expect.objectContaining({ event: "apps-removed", reason: "unreadable" }),
    );
  });

  testModes("counts as empty once others could have written the file", async () => {
    await open().useLocalApp("claude-code");
    const { connections } = accessPlaces(folder);
    await chmod(connections, 0o666);
    expect(await names()).toEqual([]);
    await open().useLocalApp("codex-mcp-client");
    expect(await names()).toEqual(["Codex"]);
    expect((await stat(connections)).mode & 0o777).toBe(0o600);
  });

  testModes("is dropped by whichever part of Nido first repairs the folder", async () => {
    for (const repair of [
      () => readProgramKey(folder),
      () => open().useLocalApp("codex-mcp-client"),
    ]) {
      await open().useLocalApp("claude-code");
      await chmod(folder, 0o777);
      await repair();
      expect(await names()).not.toContain("Claude Code");
      expect((await stat(folder)).mode & 0o777).toBe(0o700);
    }
  });

  testModes("doesn't hide that others could read the key when an app's call is saved", async () => {
    const key = await readProgramKey(folder);
    await chmod(folder, 0o755);
    await open().useLocalApp("claude-code");
    expect(await readProgramKey(folder)).not.toBe(key);
    expect(await names()).toEqual(["Claude Code"]);
  });

  it("fails without changing anything when the folder can't be used", async () => {
    await writeFile(folder, "not a folder");
    await expect(open().useLocalApp("claude-code")).rejects.toThrow();
    expect(await readFile(folder, "utf8")).toBe("not a folder");
  });
});
