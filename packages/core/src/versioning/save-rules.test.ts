// Check every exclusion, the order of the rules, and which history gets each file. A mistake
// could silently expose a private file or stop saving a file.
import { describe, expect, test } from "bun:test";
import {
  classifyPath,
  historyOf,
  type PathDecision,
  type PathFacts,
  type RulesContext,
  type SkipRule,
} from "./save-rules.js";
import {
  defaultVersionHistorySettings,
  type VersionHistorySettings,
} from "./version-history-settings.js";

const MB = 1024 * 1024;
const TEMP_ENDING = ".nido-0192f0c4-7b1e-7c3a-9d42-6f1e2a3b4c5d.tmp";
const main: PathDecision = { action: "save", history: "main" };
const deviceOnly: PathDecision = { action: "save", history: "device-only" };
const enter: PathDecision = { action: "enter" };
const skipped = (rule: SkipRule): PathDecision => ({ action: "skip", rule });
const file: PathFacts = { kind: "file", size: 10 };
const folder: PathFacts = { kind: "directory" };

function settings(changes: Partial<VersionHistorySettings> = {}): VersionHistorySettings {
  return { ...defaultVersionHistorySettings(), ...changes };
}

function decide(
  path: string,
  facts: PathFacts = file,
  using: VersionHistorySettings = settings(),
  context: Partial<RulesContext> = {},
): PathDecision {
  return classifyPath(path, facts, using, { repositories: [], ...context });
}

describe("classifyPath", () => {
  test("saves ordinary files, hidden files, chats and links to the main history", () => {
    for (const path of ["notes/today.md", ".hidden/config", ".gitignore", "Chats/plan/chat.json"]) {
      expect(decide(path)).toEqual(main);
    }
    expect(decide("link-to-folder", { kind: "symlink" })).toEqual(main);
    expect(decide("notes", folder)).toEqual(enter);
  });

  test("rule 1: leaves out Nido's temporary files anywhere", () => {
    expect(decide(`notes/today.md${TEMP_ENDING}`)).toEqual(skipped("temporary"));
    expect(decide(TEMP_ENDING)).toEqual(skipped("temporary"));
    expect(decide(`copy${TEMP_ENDING}`, folder)).toEqual(skipped("temporary"));
    expect(decide(`copy${TEMP_ENDING}/a.md`)).toEqual(skipped("temporary"));
    // Another program's temporary file belongs to the user.
    expect(decide("notes/today.tmp")).toEqual(main);
  });

  test("rule 1: in .nido, leaves out every name that ends in .tmp", () => {
    expect(decide(".nido/content/a.json.tmp")).toEqual(skipped("temporary"));
    expect(decide(".nido/nest.json.tmp")).toEqual(skipped("temporary"));
    expect(decide(".nido/brain/memory/facts.md.TMP")).toEqual(skipped("temporary"));
    expect(decide(".nido/audit/moves.tmp/a.json")).toEqual(skipped("temporary"));
  });

  test("rule 2: leaves out .git names anywhere, in any case", () => {
    expect(decide(".git", folder)).toEqual(skipped("git-folder"));
    expect(decide(".git/config")).toEqual(skipped("git-folder"));
    expect(decide("code/site/.git")).toEqual(skipped("git-folder"));
    expect(decide("code/site/.GIT/HEAD")).toEqual(skipped("git-folder"));
    expect(decide(".github/workflows/ci.yml")).toEqual(main);
    expect(decide("notes/.gitkeep")).toEqual(main);
  });

  test("rule 3: in .nido, saves the Nest's record, the ID records and the activity log", () => {
    for (const path of [".nido", ".nido/content", ".nido/content/items", ".nido/audit"]) {
      expect(decide(path, folder)).toEqual(enter);
    }
    expect(decide(".nido/nest.json")).toEqual(main);
    expect(decide(".nido/content/a.json")).toEqual(main);
    expect(decide(".nido/content/items/a.json")).toEqual(main);
    expect(decide(".nido/audit/content/events.jsonl")).toEqual(main);
  });

  test("rule 3: keeps the chosen AI memory on the device", () => {
    expect(decide(".nido/brain", folder)).toEqual(enter);
    expect(decide(".nido/brain/profile", folder)).toEqual(enter);
    expect(decide(".nido/brain/profile/about.md")).toEqual(deviceOnly);
    expect(decide(".nido/brain/memory/2026/facts.md")).toEqual(deviceOnly);

    const onlyProfile = settings({ brainFolders: ["profile"] });
    expect(decide(".nido/brain/profile/about.md", file, onlyProfile)).toEqual(deviceOnly);
    expect(decide(".nido/brain/memory", folder, onlyProfile)).toEqual(skipped("nido-internal"));
    expect(decide(".nido/brain/profile/a.md", file, settings({ brainFolders: [] }))).toEqual(
      skipped("nido-internal"),
    );
  });

  test("rule 3: leaves out everything else in .nido, and what a later version adds", () => {
    for (const path of [
      ".nido/catalog/index.json",
      ".nido/trash/a/note.md",
      ".nido/brain/notes.md",
      ".nido/brain/episodes/1.md",
      ".nido/brain/profile-old/a.md",
      ".nido/content-old/a.json",
      ".nido/something-new/a",
      ".NIDO/brain/profile/a.md",
    ]) {
      expect(decide(path)).toEqual(skipped("nido-internal"));
    }
    expect(decide(".nido/catalog", folder)).toEqual(skipped("nido-internal"));
    // A link in place of the folder could lead anywhere.
    expect(decide(".nido", { kind: "symlink" })).toEqual(skipped("nido-internal"));
  });

  test("rule 3: no pattern, .gitignore or size limit applies to these records", () => {
    const strict = settings({
      sizeLimitBytes: 1,
      excludePatterns: ["**/*.json", "**/audit", "**/.nido", "**/*.md"],
    });
    const facts: PathFacts = { kind: "file", size: 5 * MB, gitIgnored: true };
    expect(decide(".nido", folder, strict)).toEqual(enter);
    expect(decide(".nido/audit", folder, strict)).toEqual(enter);
    expect(decide(".nido/nest.json", facts, strict)).toEqual(main);
    expect(decide(".nido/content/a.json", facts, strict)).toEqual(main);
    expect(decide(".nido/audit/log.jsonl", facts, strict)).toEqual(main);
    expect(decide(".nido/brain/memory/facts.md", facts, strict)).toEqual(deviceOnly);
  });

  test("rule 4: leaves a repository out unless its files are saved too", () => {
    const site = { repositories: ["code/site"] };
    expect(decide("code/site", folder, settings(), site)).toEqual(skipped("repository"));
    expect(decide("code/site/index.html", file, settings(), site)).toEqual(skipped("repository"));
    expect(decide("code/site-notes.md", file, settings(), site)).toEqual(main);
    const ownGit = settings({ repositories: new Map([["code/site", "own-git"]]) });
    expect(decide("code/site", folder, ownGit, site)).toEqual(skipped("repository"));

    const saved = settings({ repositories: new Map([["code/site", "save-files"]]) });
    expect(decide("code/site", folder, saved, site)).toEqual(enter);
    expect(decide("code/site/index.html", file, saved, site)).toEqual(main);
    expect(
      decide("code/site/dist/app.js", { ...file, repositoryIgnored: true }, saved, site),
    ).toEqual(skipped("repository-ignored"));
    // A repository inside a repository has its own choice.
    expect(
      decide("code/site/lib/a.js", file, saved, { repositories: ["code/site", "code/site/lib"] }),
    ).toEqual(skipped("repository"));
  });

  test("rule 5: leaves out what a pattern matches, and everything inside a folder it matches", () => {
    const pattern = skipped("excluded-pattern");
    for (const path of [
      ".DS_Store",
      "photos/.DS_Store",
      "code/node_modules/left-pad/index.js",
      "code/__pycache__/a.pyc",
      "code/.pytest_cache/a",
      "notes/.today.md.swp",
      "docs/~$report.docx",
      "vault/.obsidian/workspace.json",
      "vault/.obsidian/workspace-mobile.json",
      ".stfolder/a",
      ".stversions/a.md",
      "vault/.trash/a.md",
      "server/.env",
      "keys/site.pem",
      ".secret/site.key",
    ]) {
      expect(decide(path)).toEqual(pattern);
      expect(decide(path, file, settings({ excludePatterns: [] }))).toEqual(main);
    }
    expect(decide("code/node_modules", folder)).toEqual(pattern);
    expect(decide("server/.env.example")).toEqual(main);
    expect(decide("vault/.obsidian/app.json")).toEqual(main);
  });

  test("rule 5: checks only the path itself when the folders above were checked", () => {
    const inside = "code/node_modules/left-pad/index.js";
    expect(decide(inside, file, settings(), { foldersChecked: true })).toEqual(main);
  });

  test("rule 6: leaves out Git-ignored files unless the setting is off", () => {
    const ignored: PathFacts = { ...file, gitIgnored: true };
    expect(decide("build/out.js", ignored)).toEqual(skipped("git-ignored"));
    expect(decide("build/out.js", ignored, settings({ excludeGitIgnored: false }))).toEqual(main);
  });

  test("rule 7: leaves out a file over the size limit, and saves one exactly at it", () => {
    const video = (size: number): PathFacts => ({ kind: "file", size });
    expect(decide("video.mp4", video(50 * MB))).toEqual(main);
    expect(decide("video.mp4", video(50 * MB + 1))).toEqual(skipped("size-limit"));
    expect(decide("video.mp4", video(900 * MB), settings({ sizeLimitBytes: null }))).toEqual(main);
  });

  test("rule 8: keeps device-only folders on the device", () => {
    const using = settings({ deviceOnlyFolders: ["private", "notes/diary.md"] });
    expect(decide("private", folder, using)).toEqual(enter);
    expect(decide("private/a.md", file, using)).toEqual(deviceOnly);
    expect(decide("notes/diary.md", file, using)).toEqual(deviceOnly);
    expect(decide("private-notes/a.md", file, using)).toEqual(main);
    expect(decide("work/private/a.md", file, using)).toEqual(main);
    // The other rules still leave files out there.
    expect(decide("private/.env", file, using)).toEqual(skipped("excluded-pattern"));
  });

  test("the first rule that matches decides", () => {
    const using = settings({ sizeLimitBytes: 1, deviceOnlyFolders: ["a"] });
    const facts: PathFacts = { kind: "file", size: 5, gitIgnored: true, repositoryIgnored: true };
    const context = { repositories: ["a/repo"] };
    const rule = (path: string, about = facts) => decide(path, about, using, context);
    expect(rule(`.git/x${TEMP_ENDING}`)).toEqual(skipped("temporary"));
    expect(rule(".nido/.git/x")).toEqual(skipped("git-folder"));
    expect(rule(".nido/node_modules/x")).toEqual(skipped("nido-internal"));
    expect(rule("a/repo/node_modules/x")).toEqual(skipped("repository"));
    expect(rule("a/node_modules/x")).toEqual(skipped("repository-ignored"));
    expect(rule("a/node_modules/x", { ...facts, repositoryIgnored: false })).toEqual(
      skipped("excluded-pattern"),
    );
    expect(rule("a/x", { ...facts, repositoryIgnored: false })).toEqual(skipped("git-ignored"));
    expect(rule("a/x", { kind: "file", size: 5 })).toEqual(skipped("size-limit"));
    expect(rule("a/x", { kind: "file", size: 1 })).toEqual(deviceOnly);
  });
});

describe("historyOf", () => {
  const privateRecords = new Set([".nido/content/b.json"]);

  test("with a device-only folder, keeps the activity log and private records on the device", () => {
    const using = settings({ deviceOnlyFolders: ["private"] });
    expect(historyOf(".nido/audit/content/events.jsonl", using, privateRecords)).toBe(
      "device-only",
    );
    expect(historyOf(".nido/content/b.json", using, privateRecords)).toBe("device-only");
    expect(historyOf(".nido/content/a.json", using, privateRecords)).toBe("main");
    expect(historyOf(".nido/nest.json", using, privateRecords)).toBe("main");
  });

  test("everything in a private folder of records is private, and nothing beside it", () => {
    const using = settings({ deviceOnlyFolders: ["private"] });
    const folder = new Set([".nido/content/items"]);
    expect(historyOf(".nido/content/items/a.json", using, folder)).toBe("device-only");
    expect(historyOf(".nido/content/items.json", using, folder)).toBe("main");
  });

  test("AI memory alone doesn't move the activity log", () => {
    expect(historyOf(".nido/audit/content/events.jsonl", settings())).toBe("main");
  });

  test("marking .nido itself doesn't move the Nest's record", () => {
    const using = settings({ deviceOnlyFolders: [".nido"] });
    expect(historyOf(".nido/nest.json", using)).toBe("main");
    expect(historyOf(".nido/content/a.json", using)).toBe("main");
  });
});
