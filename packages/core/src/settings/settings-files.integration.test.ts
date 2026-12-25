import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeFileSystem } from "../filesystem/filesystem.js";
import { SettingsError } from "./settings-errors.js";
import { readSettings, settingsFilePath, updateSettings } from "./settings-files.js";

async function withHome(run: (homePath: string) => Promise<void>): Promise<void> {
  const homePath = await mkdtemp(join(tmpdir(), "nido-settings-files-"));
  try {
    await mkdir(join(homePath, ".nido"));
    await writeFile(join(homePath, ".nido", "home.json"), "{}\n");
    await run(homePath);
  } finally {
    await rm(homePath, { recursive: true, force: true });
  }
}

async function writeSettingsText(homePath: string, text: string): Promise<void> {
  await mkdir(join(homePath, ".nido", "settings"), { recursive: true });
  await writeFile(settingsFilePath(homePath), text);
}

async function refusal(promise: Promise<unknown>): Promise<SettingsError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SettingsError) return error;
    throw error;
  }
  throw new Error("expected a SettingsError");
}

describe("readSettings", () => {
  test("a missing file gives the defaults and creates nothing", async () => {
    await withHome(async (homePath) => {
      const snapshot = await readSettings(homePath);
      expect(snapshot.status).toBe("missing");
      expect(snapshot.revision).toBeNull();
      expect(snapshot.values["appearance.theme"]).toBe("nido-light");
      expect(await readdir(join(homePath, ".nido"))).toEqual(["home.json"]);
    });
  });

  test("the revision is the SHA-256 of the file text", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, '{ "appearance.theme": "nido-dark" }\n');
      const snapshot = await readSettings(homePath);
      expect(snapshot.status).toBe("ok");
      expect(snapshot.values["appearance.theme"]).toBe("nido-dark");
      expect(snapshot.revision).toBe(
        new Bun.CryptoHasher("sha256")
          .update('{ "appearance.theme": "nido-dark" }\n')
          .digest("hex"),
      );
    });
  });

  test("refuses a symlinked settings file or folder without reading the target", async () => {
    await withHome(async (homePath) => {
      const outside = await mkdtemp(join(tmpdir(), "nido-settings-outside-"));
      try {
        await writeFile(join(outside, "settings.json"), '{ "appearance.theme": "nido-dark" }');

        await mkdir(join(homePath, ".nido", "settings"));
        await symlink(join(outside, "settings.json"), settingsFilePath(homePath));
        const linkedFile = await readSettings(homePath);
        expect(linkedFile.status).toBe("invalid");
        expect(linkedFile.values["appearance.theme"]).toBe("nido-light");
        expect(linkedFile.issues[0]?.code).toBe("symlink");

        await rm(join(homePath, ".nido", "settings"), { recursive: true });
        await symlink(outside, join(homePath, ".nido", "settings"));
        expect((await readSettings(homePath)).issues[0]?.code).toBe("symlink");
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  test("a folder named settings.json is not a file", async () => {
    await withHome(async (homePath) => {
      await mkdir(settingsFilePath(homePath), { recursive: true });
      const snapshot = await readSettings(homePath);
      expect(snapshot.status).toBe("invalid");
      expect(snapshot.issues[0]?.code).toBe("not-a-file");
    });
  });
  test("an unreadable file is a broken file, explained in plain words", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}");
      const failingRead = (code: string) => ({
        ...nodeFileSystem,
        readText: () =>
          Promise.reject(
            Object.assign(new Error(`${code}: open '${settingsFilePath(homePath)}'`), { code }),
          ),
      });

      const denied = await readSettings(homePath, { fs: failingRead("EACCES") });
      expect(denied.status).toBe("invalid");
      expect(denied.values["appearance.theme"]).toBe("nido-light");
      expect(denied.issues).toEqual([
        {
          severity: "error",
          code: "unreadable",
          message: "Unable to read settings.json: permission denied.",
        },
      ]);

      const unknown = await readSettings(homePath, { fs: failingRead("EXDEV") });
      expect(unknown.issues[0]?.message).toBe(
        "Unable to read settings.json: an unexpected error (EXDEV).",
      );
      expect(unknown.issues[0]?.message).not.toContain(homePath);
    });
  });

  test("a file removed between the check and the read counts as missing", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}");
      const snapshot = await readSettings(homePath, {
        fs: {
          ...nodeFileSystem,
          readText: () => Promise.reject(Object.assign(new Error("gone"), { code: "ENOENT" })),
        },
      });
      expect(snapshot.status).toBe("missing");
    });
  });

  test("an error without a system code isn't hidden", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}");
      const read = readSettings(homePath, {
        fs: { ...nodeFileSystem, readText: () => Promise.reject(new TypeError("bug")) },
      });
      await expect(read).rejects.toThrow("bug");
    });
  });

  test("refuses to save over a file it can't read", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}");
      const error = await refusal(
        updateSettings(
          homePath,
          { set: { "appearance.theme": "nido-dark" } },
          {
            ...nodeFileSystem,
            readText: () => Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" })),
          },
        ),
      );
      expect(error.code).toBe("settings-file-invalid");
      expect(error.message).toBe(
        "Unable to read settings.json: permission denied. Nothing was changed.",
      );
    });
  });
});

describe("updateSettings", () => {
  test("the first save creates the folder and file", async () => {
    await withHome(async (homePath) => {
      const snapshot = await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      expect(snapshot.status).toBe("ok");
      expect(snapshot.values["appearance.theme"]).toBe("nido-dark");
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(
        '{\n  "appearance.theme": "nido-dark"\n}\n',
      );
      expect(await readdir(join(homePath, ".nido", "settings"))).toEqual(["settings.json"]);
    });
  });

  test("keeps comments and leaves no temp files", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, '{\n  // night\n  "appearance.theme": "nido-light"\n}\n');
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(
        '{\n  // night\n  "appearance.theme": "nido-dark"\n}\n',
      );
      expect(await readdir(join(homePath, ".nido", "settings"))).toEqual(["settings.json"]);
    });
  });

  test("a client value keeps comments and resolves for that client only", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, '{\n  // shared\n  "files.hideGitIgnored": false\n}\n');
      const saved = await updateSettings(homePath, {
        set: { "files.hideGitIgnored": true },
        client: "cli",
      });
      expect(saved).toMatchObject({
        client: "cli",
        values: { "files.hideGitIgnored": true },
        sources: { "files.hideGitIgnored": "client" },
      });
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(
        '{\n  // shared\n  "files.hideGitIgnored": false,\n  "[cli]": {\n    "files.hideGitIgnored": true\n  }\n}\n',
      );
      const shared = await readSettings(homePath);
      expect(shared.client).toBeNull();
      expect(shared.values["files.hideGitIgnored"]).toBe(false);
      expect((await readSettings(homePath, { client: "web" })).values["files.hideGitIgnored"]).toBe(
        false,
      );

      await updateSettings(homePath, { unset: ["files.hideGitIgnored"], client: "cli" });
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(
        '{\n  // shared\n  "files.hideGitIgnored": false\n}\n',
      );
    });
  });

  test("refuses an unknown client before touching the disk", async () => {
    await withHome(async (homePath) => {
      const error = await refusal(
        updateSettings(homePath, { set: { "files.hide": [] }, client: "phone" }),
      );
      expect(error.code).toBe("invalid-edit");
      expect(await readdir(join(homePath, ".nido"))).toEqual(["home.json"]);
    });
  });

  test("an edit that changes nothing doesn't write", async () => {
    await withHome(async (homePath) => {
      const missing = await updateSettings(homePath, { unset: ["appearance.theme"] });
      expect(missing.status).toBe("missing");
      expect(await readdir(join(homePath, ".nido"))).toEqual(["home.json"]);

      await writeSettingsText(homePath, '{ "appearance.theme": "nido-dark" }');
      const before = await stat(settingsFilePath(homePath));
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } });
      expect((await stat(settingsFilePath(homePath))).mtimeMs).toBe(before.mtimeMs);
    });
  });

  test("refuses to save over a file with a syntax error", async () => {
    await withHome(async (homePath) => {
      const broken = '{ "appearance.theme": "nido-dark", oops }';
      await writeSettingsText(homePath, broken);
      const error = await refusal(
        updateSettings(homePath, { set: { "appearance.theme": "nido-light" } }),
      );
      expect(error.code).toBe("settings-file-invalid");
      expect(error.message).toContain("Fix settings.json first");
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(broken);
    });
  });

  test("refuses to save through a symlink", async () => {
    await withHome(async (homePath) => {
      const outside = await mkdtemp(join(tmpdir(), "nido-settings-outside-"));
      try {
        const target = join(outside, "settings.json");
        await writeFile(target, "{}");
        await mkdir(join(homePath, ".nido", "settings"));
        await symlink(target, settingsFilePath(homePath));
        const error = await refusal(
          updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } }),
        );
        expect(error.code).toBe("settings-file-invalid");
        expect(await readFile(target, "utf8")).toBe("{}");
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  test("refuses an invalid edit before touching the disk", async () => {
    await withHome(async (homePath) => {
      const error = await refusal(
        updateSettings(homePath, { set: { "appearance.theme": "dark" } }),
      );
      expect(error.code).toBe("invalid-edit");
      expect(await readdir(join(homePath, ".nido"))).toEqual(["home.json"]);
    });
  });

  test("refuses a crossed pair of Source mode limits and leaves the file unchanged", async () => {
    await withHome(async (homePath) => {
      const text = '{\n  "source.warnAboveMB": 5,\n  "source.downloadOnlyAboveMB": 50\n}\n';
      await writeSettingsText(homePath, text);
      const lower = await refusal(
        updateSettings(homePath, { set: { "source.downloadOnlyAboveMB": 4 } }),
      );
      expect(lower.code).toBe("invalid-edit");
      expect(lower.message).toBe(
        "Unable to set source.downloadOnlyAboveMB lower than the warning limit (5 MB).",
      );
      const higher = await refusal(
        updateSettings(homePath, { set: { "source.warnAboveMB": 60 }, client: "web" }),
      );
      expect(higher.message).toBe(
        "Unable to set source.warnAboveMB higher than the Download-only limit (50 MB).",
      );
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(text);
      await updateSettings(homePath, { set: { "source.downloadOnlyAboveMB": 5 } });
      expect((await readSettings(homePath)).values["source.downloadOnlyAboveMB"]).toBe(5);
    });
  });

  test("an old crossed pair doesn't block other edits, and a fixing edit is judged on the new pair", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(
        homePath,
        '{ "source.warnAboveMB": 60, "source.downloadOnlyAboveMB": 40 }\n',
      );
      const snapshot = await readSettings(homePath);
      expect(snapshot.values["source.warnAboveMB"]).toBe(5);
      expect(snapshot.issues.map((issue) => issue.key)).toEqual(["source.downloadOnlyAboveMB"]);
      await updateSettings(homePath, { set: { "files.hideDotfiles": false } });
      const still = await refusal(
        updateSettings(homePath, { set: { "source.downloadOnlyAboveMB": 55 } }),
      );
      expect(still.message).toContain("lower than the warning limit (60 MB)");
      await updateSettings(homePath, { set: { "source.downloadOnlyAboveMB": 70 } });
      expect((await readSettings(homePath)).issues).toEqual([]);
    });
  });

  test("refuses an unset whose default would cross the pair", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(
        homePath,
        '{ "source.warnAboveMB": 60, "source.downloadOnlyAboveMB": 70 }\n',
      );
      const error = await refusal(
        updateSettings(homePath, { unset: ["source.downloadOnlyAboveMB"] }),
      );
      expect(error.message).toBe(
        "Unable to unset source.downloadOnlyAboveMB: its default (50 MB) is lower than the warning limit (60 MB).",
      );
    });
  });

  test("concurrent saves in one process both land", async () => {
    await withHome(async (homePath) => {
      await Promise.all([
        updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } }),
        updateSettings(homePath, { set: { "appearance.iconOverrides": { "nido-default": {} } } }),
      ]);
      const snapshot = await readSettings(homePath);
      expect(snapshot.values["appearance.theme"]).toBe("nido-dark");
      expect(snapshot.values["appearance.iconOverrides"]).toEqual({ "nido-default": {} });
    });
  });

  test("gives up with settings-conflict when the file keeps changing", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}\n");
      let writes = 0;
      const fs = {
        ...nodeFileSystem,
        async writeTextExclusive(path: string, content: string) {
          await nodeFileSystem.writeTextExclusive?.(path, content);
          writes++;
          await writeFile(settingsFilePath(homePath), `{ "editor.revision": ${writes} }\n`);
        },
      };
      const error = await refusal(
        updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } }, fs),
      );
      expect(error.code).toBe("settings-conflict");
      expect(writes).toBe(3);
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe('{ "editor.revision": 3 }\n');
      expect(await readdir(join(homePath, ".nido", "settings"))).toEqual(["settings.json"]);
    });
  });

  test("retries on top of another writer's change instead of overwriting it", async () => {
    await withHome(async (homePath) => {
      await writeSettingsText(homePath, "{}\n");
      let interfered = false;
      const fs = {
        ...nodeFileSystem,
        async writeTextExclusive(path: string, content: string) {
          await nodeFileSystem.writeTextExclusive?.(path, content);
          if (interfered) return;
          interfered = true;
          await writeFile(settingsFilePath(homePath), '{\n  "editor.font": "mono"\n}\n');
        },
      };
      await updateSettings(homePath, { set: { "appearance.theme": "nido-dark" } }, fs);
      expect(await readFile(settingsFilePath(homePath), "utf8")).toBe(
        '{\n  "editor.font": "mono",\n  "appearance.theme": "nido-dark"\n}\n',
      );
    });
  });

  test("one icon edit keeps a hand edit made while it was saving", async () => {
    await withHome(async (homePath) => {
      const handEdited =
        '{\n  "appearance.iconOverrides": {\n    "nido-default": {\n      "ui.search": { "library": "lucide", "name": "Search" }\n    }\n  }\n}\n';
      await writeSettingsText(homePath, "{}\n");
      let interfered = false;
      const fs = {
        ...nodeFileSystem,
        async writeTextExclusive(path: string, content: string) {
          await nodeFileSystem.writeTextExclusive?.(path, content);
          if (interfered) return;
          interfered = true;
          await writeFile(settingsFilePath(homePath), handEdited);
        },
      };
      const snapshot = await updateSettings(
        homePath,
        {
          iconOverride: {
            theme: "nido-default",
            role: "ui.home",
            icon: { library: "lucide", name: "House" },
          },
        },
        fs,
      );
      expect(snapshot.values["appearance.iconOverrides"]).toEqual({
        "nido-default": {
          "ui.search": { library: "lucide", name: "Search" },
          "ui.home": { library: "lucide", name: "House" },
        },
      });
    });
  });
});
