import { describe, expect, test } from "bun:test";
import {
  isGitName,
  isGitPath,
  isInsideGit,
  isInternalPath,
  isNidoName,
  isNidoTempName,
  nidoTempName,
} from "./nest-exclusions.js";

// Test near misses too. An overly broad exclusion can hide a user's file from every caller.

describe("nest exclusions", () => {
  test.each([".nido", ".NIDO", ".Nido"])("%s is Nido's folder", (name) => {
    expect(isNidoName(name)).toBe(true);
  });

  test("a temp name that would pass 255 bytes is the ending alone", () => {
    const id = "019ad0c2-6f3e-7b4a-9c1d-2e3f4a5b6c7d";
    const fits = `notes/${"a".repeat(209)}`;
    expect(nidoTempName(fits, id)).toBe(`${fits}.nido-${id}.tmp`);
    const long = `notes/${"é".repeat(110)}.md`;
    expect(nidoTempName(long, id)).toBe(`notes/.nido-${id}.tmp`);
    expect(isNidoTempName(`.nido-${id}.tmp`)).toBe(true);
  });

  test("Nido's temp names are recognized, and a person's .tmp files aren't", () => {
    const id = "019ad0c2-6f3e-7b4a-9c1d-2e3f4a5b6c7d";
    expect(isNidoTempName(nidoTempName("page.md", id))).toBe(true);
    expect(isNidoTempName(nidoTempName("page.md", id).toUpperCase(), "win32")).toBe(true);
    for (const name of ["page.md.tmp", `page.md.${id}.tmp`, "page.md.nido-1.tmp", "nido.tmp"]) {
      expect(isNidoTempName(name)).toBe(false);
    }
  });

  test.each([".git", ".GIT", ".Git"])("%s is Git's", (name) => {
    expect(isGitName(name)).toBe(true);
  });

  test.each([".github", ".gitignore", ".gitattributes", ".gitmodules", "git", ".git.bak", "nido"])(
    "%s is a person's own entry",
    (name) => {
      expect(isNidoName(name)).toBe(false);
      expect(isGitName(name)).toBe(false);
    },
  );

  test("a sync tool's marker, versions folder and ignore file are a person's own", () => {
    for (const path of [".stfolder", ".stversions/notes~20261119.md", ".stignore"]) {
      expect(isGitPath(path)).toBe(false);
      expect(isInternalPath(path)).toBe(false);
    }
  });

  test("finds .nido and .git at any depth, in any case", () => {
    expect(isInternalPath(".nido")).toBe(true);
    expect(isInternalPath(".nido/catalog/index.json")).toBe(true);
    expect(isInternalPath("code/app/.git")).toBe(true);
    expect(isInternalPath("code/app/.GIT/HEAD")).toBe(true);
    expect(isInternalPath("code/.github/workflows/ci.yml")).toBe(false);
    expect(isInternalPath("notes/.gitignore")).toBe(false);
  });

  test("puts what's inside a .git inside it, but not the .git itself", () => {
    expect(isInsideGit(".git/HEAD")).toBe(true);
    expect(isInsideGit("code/app/.Git/refs/heads/main")).toBe(true);
    expect(isInsideGit(".git")).toBe(false);
    expect(isInsideGit("code/app/.git")).toBe(false);
    expect(isInsideGit("code/.github/workflows")).toBe(false);
  });

  test("finds the paths Nido never writes: a .git and what's inside it", () => {
    expect(isGitPath(".git/config")).toBe(true);
    expect(isGitPath("code/.git")).toBe(true);
    expect(isGitPath(".nido/content")).toBe(false);
    expect(isGitPath("notes/.gitignore")).toBe(false);
  });

  // Windows opens these as `.git` or `.nido`; elsewhere they're other names.
  test.each([
    [".git.", isGitName],
    [".git ", isGitName],
    [".git. .", isGitName],
    [".git::$INDEX_ALLOCATION", isGitName],
    ["GIT~1", isGitName],
    [".nido.", isNidoName],
    ["NIDO~1", isNidoName],
  ])("on Windows, %s is a tool's name", (name, isName) => {
    expect(isName(name, "win32")).toBe(true);
    expect(isName(name, "linux")).toBe(false);
  });

  test("on Windows, finds those spellings in a path, for writes and walks alike", () => {
    expect(isGitPath("code/.git./config", "win32")).toBe(true);
    expect(isGitPath("code/git~1/hooks/pre-commit", "win32")).toBe(true);
    expect(isInternalPath(".nido::$DATA/nest.json", "win32")).toBe(true);
    expect(isInsideGit("code/.git /HEAD", "win32")).toBe(true);
    expect(isGitPath("code/.git./config", "darwin")).toBe(false);
    expect(isGitPath("notes/git~2", "win32")).toBe(false);
  });
});
