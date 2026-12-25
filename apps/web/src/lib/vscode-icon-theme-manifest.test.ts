import { describe, expect, it } from "vitest";
import {
  collectIconThemeAssetPaths,
  collectIconThemeIconIds,
  getIconThemeMappings,
  resolveFileIconId,
  resolveFolderIconId,
  resolveIconAssetPath,
} from "./vscode-icon-theme-manifest";

const theme = {
  iconDefinitions: {},
  file: "file",
  folder: "folder",
  folderExpanded: "folder-open",
  rootFolder: "root",
  rootFolderExpanded: "root-open",
  fileNames: {
    "README.md": "readme",
    "funding.yml": "yaml-funding",
    ".github/funding.yml": "github-funding",
  },
  fileExtensions: { md: "markdown", ts: "typescript", "d.ts": "typescript-def", toml: "toml" },
  languageIds: { matlab: "matlab" },
  folderNames: {
    docs: "folder-docs",
    src: "folder-src",
    workflows: "folder-workflows",
    ".github/workflows": "folder-gh-workflows",
  },
  folderNamesExpanded: {
    src: "folder-src-open",
    workflows: "folder-workflows-open",
    ".github/workflows": "folder-gh-workflows-open",
  },
  rootFolderNames: { nido: "root-nido" },
  light: {
    file: "file_light",
    fileNames: { "funding.yml": "yaml-funding_light" },
    fileExtensions: { toml: "toml_light" },
    folderNames: { src: "folder-src_light" },
  },
};
const mappings = getIconThemeMappings(theme);

describe("VS Code icon theme manifest resolution", () => {
  it("matches file names case-insensitively before compound and simple extensions", () => {
    expect(resolveFileIconId(mappings, "readme.MD")).toBe("readme");
    expect(resolveFileIconId(mappings, "notes.md")).toBe("markdown");
    expect(resolveFileIconId(mappings, "example.D.TS")).toBe("typescript-def");
    expect(resolveFileIconId(mappings, "app.ts")).toBe("typescript");
  });

  it("matches the most specific parent-qualified name in the relative path", () => {
    const funding = (relativePath: string) =>
      resolveFileIconId(mappings, "FUNDING.yml", { relativePath });
    expect(funding(".github/FUNDING.yml")).toBe("github-funding");
    expect(funding("packages/app/.github/FUNDING.yml")).toBe("github-funding");
    expect(funding("./.github\\FUNDING.yml")).toBe("github-funding");
    expect(funding("docs/FUNDING.yml")).toBe("yaml-funding");
    expect(
      resolveFolderIconId(mappings, "workflows", true, { relativePath: "repo/.github/workflows" }),
    ).toBe("folder-gh-workflows-open");
    expect(resolveFolderIconId(mappings, "workflows", false)).toBe("folder-workflows");
  });

  it("uses language IDs after names and extensions, then the default file", () => {
    expect(resolveFileIconId(mappings, "model.m", { languageId: "MATLAB" })).toBe("matlab");
    expect(resolveFileIconId(mappings, "notes.md", { languageId: "matlab" })).toBe("markdown");
    expect(resolveFileIconId(mappings, "unknown.unknown")).toBe("file");
    expect(resolveFileIconId(mappings, "")).toBe("file");
  });

  it("applies light overrides only at the same specificity and to defaults", () => {
    const light = { appearance: "light" } as const;
    expect(resolveFileIconId(mappings, "config.toml", light)).toBe("toml_light");
    expect(resolveFileIconId(mappings, "config.toml", { appearance: "dark" })).toBe("toml");
    expect(resolveFileIconId(mappings, "unknown.unknown", light)).toBe("file_light");
    // A dark-only qualified path outranks a less specific light basename override.
    expect(
      resolveFileIconId(mappings, "funding.yml", { ...light, relativePath: ".github/funding.yml" }),
    ).toBe("github-funding");
    expect(resolveFileIconId(mappings, "funding.yml", light)).toBe("yaml-funding_light");
  });

  it("pairs closed and expanded folders, falling back to the closed name when expanded", () => {
    expect(resolveFolderIconId(mappings, "src", false)).toBe("folder-src");
    expect(resolveFolderIconId(mappings, "SRC", true)).toBe("folder-src-open");
    expect(resolveFolderIconId(mappings, "docs", true)).toBe("folder-docs");
    // Folder state outranks the light override: no light expanded icon, so keep dark expanded.
    expect(resolveFolderIconId(mappings, "src", true, { appearance: "light" })).toBe(
      "folder-src-open",
    );
    expect(resolveFolderIconId(mappings, "src", false, { appearance: "light" })).toBe(
      "folder-src_light",
    );
  });

  it("uses default folders for unknown names and root names only for root folders", () => {
    expect(resolveFolderIconId(mappings, "unknown", false)).toBe("folder");
    expect(resolveFolderIconId(mappings, "unknown", true)).toBe("folder-open");
    expect(resolveFolderIconId(mappings, "NIDO", true, { root: true })).toBe("root-nido");
    expect(resolveFolderIconId(mappings, "docs", false, { root: true })).toBe("root");
    expect(resolveFolderIconId(mappings, "docs", true, { root: true })).toBe("root-open");
    expect(resolveFolderIconId(mappings, "nido", false)).toBe("folder");
  });

  it("falls back through generic defaults and returns null without any folder default", () => {
    const sparse = getIconThemeMappings({ folder: "folder" });
    expect(resolveFolderIconId(sparse, "x", true)).toBe("folder");
    expect(resolveFolderIconId(sparse, "x", true, { root: true })).toBe("folder");
    const none = getIconThemeMappings({});
    expect(resolveFolderIconId(none, "x", false)).toBeNull();
    expect(resolveFileIconId(none, "x.md")).toBeNull();
  });

  it("never matches Object prototype members for user file names", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty.md"]) {
      const iconId = resolveFileIconId(mappings, name);
      expect(typeof iconId).toBe("string");
      expect(resolveIconAssetPath(theme, "constructor", "icons/")).toBeNull();
    }
    expect(resolveFolderIconId(mappings, "constructor", true)).toBe("folder-open");
  });

  it("resolves only SVG definitions inside the icon directory", () => {
    const manifest = {
      iconDefinitions: {
        good: { iconPath: "./icons/good.svg" },
        nested: { iconPath: "./icons/nested/good.svg" },
        traversal: { iconPath: "./icons/../outside.svg" },
        absolute: { iconPath: "./icons/C:/outside.svg" },
        rooted: { iconPath: "./icons//outside.svg" },
        encoded: { iconPath: "./icons/%2e%2e/outside.svg" },
        query: { iconPath: "./icons/good.svg?x" },
        wrongDirectory: { iconPath: "./other/icon.svg" },
        wrongType: { iconPath: "./icons/icon.png" },
        notString: { iconPath: 42 },
      },
    };
    expect(resolveIconAssetPath(manifest, "good", "icons/")).toBe("good.svg");
    expect(resolveIconAssetPath(manifest, "nested", "icons/")).toBe("nested/good.svg");
    expect(
      resolveIconAssetPath(
        { iconDefinitions: { m: { iconPath: "./../icons/m.svg" } } },
        "m",
        "../icons/",
      ),
    ).toBe("m.svg");
    for (const iconId of [
      "traversal",
      "absolute",
      "rooted",
      "encoded",
      "query",
      "wrongDirectory",
      "wrongType",
      "notString",
      "missing",
    ]) {
      expect(resolveIconAssetPath(manifest, iconId, "icons/"), iconId).toBeNull();
    }
  });

  it("collects every reachable icon and rejects a dangling or unsafe definition", () => {
    const manifest = {
      iconDefinitions: {
        file: { iconPath: "./icons/file.svg" },
        md: { iconPath: "./icons/md.svg" },
        md_light: { iconPath: "./icons/md_light.svg" },
      },
      file: "file",
      fileExtensions: { md: "md", markdown: "md" },
      light: { fileExtensions: { md: "md_light" } },
    };
    expect(collectIconThemeIconIds(manifest).sort()).toEqual(["file", "md", "md_light"]);
    expect(collectIconThemeAssetPaths(manifest, "icons/").sort()).toEqual([
      "file.svg",
      "md.svg",
      "md_light.svg",
    ]);
    expect(() => collectIconThemeAssetPaths({ ...manifest, folder: "missing" }, "icons/")).toThrow(
      "missing",
    );
  });
});
