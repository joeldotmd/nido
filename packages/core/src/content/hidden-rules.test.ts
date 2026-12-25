import { describe, expect, test } from "bun:test";
import { defaultSettings } from "../settings/settings-keys.js";
import {
  classifyHidden,
  DEFAULT_HIDDEN_RULES,
  hiddenRulesFromSettings,
  rulesInside,
  type HiddenRules,
} from "./hidden-rules.js";

const plain = { gitIgnored: false, implementation: false };
const hides = (path: string, rules: HiddenRules = DEFAULT_HIDDEN_RULES) =>
  classifyHidden(path, rules, plain).reason;

describe("hidden-file rules", () => {
  test("by default hide dotfiles, Thumbs.db, desktop.ini and Office lock files", () => {
    for (const path of [".env", "src/.github/workflows", ".nido", ".stfolder", "a/._photo.jpg"]) {
      expect(hides(path)).toBe("dotfile");
    }
    for (const path of ["Thumbs.db", "photos/Thumbs.db", "desktop.ini", "docs/~$report.docx"]) {
      expect(hides(path)).toBe("pattern");
    }
    expect(hides("notes/readme.md")).toBeNull();
    expect(hides(".")).toBeNull();
  });

  test("switching dotfiles off shows them", () => {
    expect(hides(".env", { ...DEFAULT_HIDDEN_RULES, hideDotfiles: false })).toBeNull();
  });

  test("user patterns match the Nest-relative path, and a folder pattern hides what's inside", () => {
    const rules = { ...DEFAULT_HIDDEN_RULES, patterns: ["**/*.log", "build", "*.{tmp,bak}"] };
    expect(hides("logs/today.log", rules)).toBe("pattern");
    expect(hides("build", rules)).toBe("pattern");
    expect(hides("build/out/app.js", rules)).toBe("pattern");
    expect(hides("old.bak", rules)).toBe("pattern");
    expect(hides("sub/old.bak", rules)).toBeNull();
    // A user list replaces the defaults whole.
    expect(hides("Thumbs.db", rules)).toBeNull();
  });

  test("below the Nest root, patterns still match the Nest-relative path", () => {
    const rules = { ...DEFAULT_HIDDEN_RULES, patterns: ["sub/notes", "build"], base: "sub" };
    expect(hides("notes", rules)).toBe("pattern");
    expect(hides("notes/today.md", rules)).toBe("pattern");
    expect(hides("build", rules)).toBeNull();
    // The base itself was asked for by path, so a pattern matching it hides nothing.
    expect(hides("notes", { ...rules, patterns: ["sub"] })).toBeNull();
  });

  test("Git-ignored items are dimmed, or hidden when hideGitIgnored is on", () => {
    const ignored = { gitIgnored: true, implementation: false };
    expect(classifyHidden("node_modules", DEFAULT_HIDDEN_RULES, ignored)).toEqual({
      show: true,
      dimmed: true,
      reason: null,
    });
    expect(
      classifyHidden("node_modules", { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true }, ignored),
    ).toEqual({ show: false, dimmed: false, reason: "git-ignore" });
  });

  test("implementation entries such as page.md are hidden even with every setting off", () => {
    const allOff = { hideDotfiles: false, hideGitIgnored: false, patterns: [], showHidden: false };
    expect(
      classifyHidden("project/page.md", allOff, { gitIgnored: false, implementation: true }),
    ).toEqual({ show: false, dimmed: false, reason: "implementation" });
  });

  test("the peek shows everything, dimmed, with the rule that hides it", () => {
    const peek = { ...DEFAULT_HIDDEN_RULES, hideGitIgnored: true, showHidden: true };
    expect(classifyHidden(".env", peek, plain)).toEqual({
      show: true,
      dimmed: true,
      reason: "dotfile",
    });
    expect(classifyHidden("dist", peek, { gitIgnored: true, implementation: false })).toEqual({
      show: true,
      dimmed: true,
      reason: "git-ignore",
    });
  });

  test("inside a folder the rules hide, what's inside shows revealed", () => {
    expect(rulesInside(".github", DEFAULT_HIDDEN_RULES, false).showHidden).toBe(true);
    expect(rulesInside("node_modules", DEFAULT_HIDDEN_RULES, true)).toBe(DEFAULT_HIDDEN_RULES);
    expect(rulesInside("docs", DEFAULT_HIDDEN_RULES, false)).toBe(DEFAULT_HIDDEN_RULES);
  });

  test("come from the files.* settings, with the peek on or off", () => {
    const values = { ...defaultSettings(), "files.hideDotfiles": false, "files.hide": ["*.log"] };
    expect(hiddenRulesFromSettings(values, { showHidden: true })).toEqual({
      hideDotfiles: false,
      hideGitIgnored: false,
      patterns: ["*.log"],
      showHidden: true,
    });
    expect(DEFAULT_HIDDEN_RULES.patterns).toEqual(["**/Thumbs.db", "**/desktop.ini", "**/~$*"]);
  });
});
