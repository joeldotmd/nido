import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { chmod, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openAccess } from "./access.js";
import { accessPlaces } from "./access-places.js";
import { openConnectedApps } from "./connected-apps.js";
import { createPairing } from "./pairing.js";
import { readProgramKey } from "./program-key.js";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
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

const EDIT = { rights: ["edit"] } as const;
const ORIGIN = "http://127.0.0.1:6436";

describe("allowing changes", () => {
  it("counts at once in a session that is already open", async () => {
    const session = open();
    const { id } = await session.useLocalApp("claude-code");
    expect(await session.mayChange(id, EDIT)).toBe(false);

    await open().setChanges(id, true, "settings");
    expect(await session.mayChange(id, EDIT)).toBe(true);
    expect((await open().list())[0]).toMatchObject({
      rights: ["read", "create", "edit", "move", "delete"],
      changesAllowed: { at: time, from: "settings" },
    });

    await open().setChanges(id, false, "terminal");
    expect(await session.mayChange(id, EDIT)).toBe(false);
    expect((await open().list())[0]?.changesAllowed).toBeNull();
  });

  it("never covers an action that a person must approve each time", async () => {
    const { id } = await open().useLocalApp("claude-code");
    await open().setChanges(id, true, "settings");
    expect(await open().mayChange(id, { rights: ["delete"] })).toBe(true);
    expect(
      await open().mayChange(id, { rights: ["delete"], asksPerson: "It can't be undone." }),
    ).toBe(false);
    expect(
      await open().mayChange(id, { rights: ["delete"], personOnly: "It can't be undone." }),
    ).toBe(false);
    expect(await open().mayChange(id, { rights: [] })).toBe(false);
  });

  it("saves and records nothing when the app already has that choice", async () => {
    const { id } = await open().useLocalApp("claude-code");
    await open().setChanges(id, true, "terminal");
    time += 1000;
    expect(await open().setChanges(id, true, "settings")).toMatchObject({
      changesAllowed: { at: time - 1000, from: "terminal" },
    });
    expect((await recorded()).filter(({ event }) => event === "app-rights-changed")).toEqual([
      expect.objectContaining({ app: "Claude Code", from: "terminal" }),
    ]);
  });

  it("ends when the app is removed: it returns with read access", async () => {
    const session = open();
    const { id } = await session.useLocalApp("claude-code");
    await open().setChanges(id, true, "settings");
    await open().remove(id, "settings");
    expect(await session.mayChange(id, EDIT)).toBe(false);
    expect(await open().setChanges(id, true, "settings")).toBeNull();
    const back = await session.useLocalApp("claude-code");
    expect(back.rights).toEqual(["read"]);
    expect(await session.mayChange(back.id, EDIT)).toBe(false);
  });

  it("stays off for apps saved before changes could be allowed", async () => {
    const { id } = await open().useLocalApp("claude-code");
    const { connections } = accessPlaces(folder);
    const saved = JSON.parse(await readFile(connections, "utf8"));
    delete saved.apps[0].changesAllowed;
    delete saved.apps[0].request;
    await writeFile(connections, JSON.stringify(saved));
    expect(await open().list()).toMatchObject([{ id, changesAllowed: null, request: null }]);
  });

  testModes("is off while others could change the list, and names the place to fix", async () => {
    const session = open();
    const { id } = await session.useLocalApp("claude-code");
    await session.setChanges(id, true, "settings");
    expect(await session.exposedPlace()).toBeNull();
    const { connections } = accessPlaces(folder);
    for (const [path, kind, loose, mode] of [
      [folder, "folder", 0o777, "700"],
      [connections, "file", 0o666, "600"],
    ] as const) {
      await chmod(path, loose);
      expect(await session.exposedPlace()).toEqual({ path, kind, mode });
      expect(await session.mayChange(id, EDIT)).toBe(false);
      expect(await session.setChanges(id, true, "settings")).toBeNull();
      await chmod(path, parseInt(mode, 8));
    }
    for (const [path, kind] of [
      [folder, "folder"],
      [connections, "file"],
    ] as const) {
      await rename(path, `${path}-real`);
      await symlink(`${path}-real`, path);
      expect(await session.exposedPlace()).toEqual({ path, kind, mode: null });
      expect(await session.mayChange(id, EDIT)).toBe(false);
      await rm(path);
      await rename(`${path}-real`, path);
    }
    await writeFile(connections, "{");
    expect(await session.mayChange(id, EDIT)).toBe(false);
  });
});

describe("an app that asks to make changes", () => {
  async function signIn(origin = ORIGIN) {
    const access = await openAccess(folder, { now: () => time });
    const { link } = await createPairing(folder, time);
    await access.signIn({
      proof: { link },
      visitor: "local",
      browser: "Chrome on Mac",
      origin,
      host: new URL(origin).host,
    });
  }
  async function asked() {
    await signIn();
    const { id } = await open().useLocalApp("claude-code");
    const answer = await open().askForChanges(id, []);
    if (answer.status !== "asked") throw new Error(answer.status);
    return { id, link: answer.link, code: answer.link.split("/").at(-1)! };
  }

  it("gets one link for all its sessions, and comes first in the list", async () => {
    const { id, link, code } = await asked();
    expect(link).toBe(`${ORIGIN}/allow/${code}`);
    expect(code).toMatch(/^[a-z2-9]{8}$/);
    time += 1000;
    await open().useLocalApp("codex-mcp-client");
    expect(await open().askForChanges(id, [])).toEqual({ status: "asked", link });
    expect(await names()).toEqual(["Claude Code", "Codex"]);
    expect(await open().requestFor(code)).toEqual({ status: "waiting", app: "Claude Code" });
  });

  it("gets a link at the address used outside this computer, if there is one", async () => {
    const { id, code } = await asked();
    const outside = "https://nido.example.com";
    await signIn(outside);
    time += 1000;
    await signIn();
    expect(await open().askForChanges(id, ["nido.example.com"])).toEqual({
      status: "asked",
      link: `${outside}/allow/${code}`,
    });
  });

  it("can make changes after a yes, and a second answer changes nothing", async () => {
    const { id, code } = await asked();
    const allowed = { status: "allowed", app: "Claude Code" } as const;
    expect(await open().answerRequest(code, true)).toEqual(allowed);
    expect(await open().answerRequest(code, false)).toEqual(allowed);
    expect(await open().askForChanges(id, [])).toEqual({ status: "allowed" });
    expect((await open().list())[0]?.changesAllowed).toEqual({ at: time, from: "link" });
    await open().setChanges(id, false, "settings");
    expect((await open().requestFor(code)).status).not.toBe("allowed");
    expect((await open().answerRequest(code, true)).status).not.toBe("allowed");
  });

  it("can't ask again for an hour after a no", async () => {
    const { id, code, link } = await asked();
    await open().answerRequest(code, false);
    expect(await open().requestFor(code)).toEqual({ status: "denied", app: "Claude Code" });
    time += HOUR_MS - 1;
    expect(await open().askForChanges(id, [])).toEqual({ status: "declined" });
    time += 1;
    const again = await open().askForChanges(id, []);
    expect(again).toMatchObject({ status: "asked" });
    expect(again).not.toEqual({ status: "asked", link });
    expect((await open().requestFor(code)).status).toBe("expired");
  });

  it("gets the same answer from Settings and the terminal", async () => {
    const { id, code } = await asked();
    await open().setChanges(id, false, "terminal");
    expect((await open().requestFor(code)).status).toBe("denied");
    expect(await open().askForChanges(id, [])).toEqual({ status: "declined" });
    await open().setChanges(id, true, "settings");
    expect((await open().requestFor(code)).status).toBe("allowed");
  });

  it("has a link that stops working after 24 hours", async () => {
    const { id, code, link } = await asked();
    time += DAY_MS;
    await open().useLocalApp("claude-code");
    expect(await open().requestFor(code)).toEqual({ status: "expired", app: "Claude Code" });
    expect((await open().answerRequest(code, true)).status).toBe("expired");
    expect(await open().mayChange(id, EDIT)).toBe(false);
    expect(await open().askForChanges(id, [])).not.toEqual({ status: "asked", link });
  });

  it("gets no link before a browser has signed in, or once it's removed", async () => {
    const { id } = await open().useLocalApp("claude-code");
    expect(await open().askForChanges(id, [])).toEqual({ status: "no-address" });
    await open().remove(id, "settings");
    expect(await open().askForChanges(id, [])).toEqual({ status: "not-connected" });
    expect(await open().requestFor("abcd2345")).toEqual({ status: "expired", app: null });
  });

  it("can't ask again for an hour after a no in the app, without a link too", async () => {
    const { id } = await open().useLocalApp("claude-code");
    expect(await open().askForChanges(id, [])).toEqual({ status: "no-address" });
    await open().setChanges(id, false, "app");
    time += HOUR_MS - 1;
    expect(await open().askForChanges(id, [])).toEqual({ status: "declined" });
    time += 1;
    expect(await open().askForChanges(id, [])).toEqual({ status: "no-address" });
    await open().setChanges(id, true, "app");
    expect(await open().mayChange(id, EDIT)).toBe(true);
  });

  it("can't answer for the user when it signs in from elsewhere", async () => {
    const { id } = await open().useLocalApp("claude-code");
    const { connections } = accessPlaces(folder);
    const saved = (await readFile(connections, "utf8")).replace('"local"', '"signed-in"');
    await writeFile(connections, saved);
    for (const allowed of [true, false]) {
      await expect(open().setChanges(id, allowed, "app")).rejects.toThrow("can't answer");
    }
    expect(await readFile(connections, "utf8")).toBe(saved);
    expect(await open().setChanges(id, true, "settings")).not.toBeNull();
  });
});
