import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import manifest from "modern-file-icons/manifest.json";
import packageJson from "modern-file-icons/package.json";
import { describe, expect, it } from "vitest";
import {
  getModernFileIconsPublicDirectory,
  getModernFileIconsRendering,
  MODERN_FILE_ICONS_ICON_DIRECTORY,
} from "./modern-file-icons-manifest";
import {
  collectIconThemeAssetPaths,
  getIconThemeMappings,
  resolveFileIconId,
  resolveFolderIconId,
} from "./vscode-icon-theme-manifest";

const packageDirectory = path.resolve(process.cwd(), "node_modules/modern-file-icons");
const mappings = getIconThemeMappings(manifest);

describe("Modern File Icons release package", () => {
  it("uses Modern File Icons 0.2.0 with the expected margins, stencil size, and asset path", () => {
    expect(packageJson.name).toBe("modern-file-icons");
    expect(packageJson.version).toBe("0.2.0");
    const rendering = getModernFileIconsRendering(manifest);
    expect(rendering.version).toBe(packageJson.version);
    expect(rendering.bleed).toBeCloseTo(1 / 3, 12);
    expect({ ...rendering.fixedSizes }).toEqual({ stencil: 24 });
    expect(getModernFileIconsPublicDirectory(rendering.version)).toBe(
      "icon-themes/modern-file-icons/0.2.0",
    );
  });

  it("resolves every reachable icon to an existing flat SVG with the bleed frame", () => {
    const assetPaths = collectIconThemeAssetPaths(manifest, MODERN_FILE_ICONS_ICON_DIRECTORY);
    expect(assetPaths).toHaveLength(1185);
    for (const assetPath of assetPaths) {
      // Vite copies the icons flat (stripBase), so runtime URLs depend on flat paths.
      expect(assetPath).toMatch(/^[^/]+\.svg$/);
      const file = path.resolve(packageDirectory, MODERN_FILE_ICONS_ICON_DIRECTORY, assetPath);
      expect(existsSync(file), assetPath).toBe(true);
    }
    // 24 icon units plus 8 units of bleed per side = bleed 1/3.
    const svg = readFileSync(path.resolve(packageDirectory, "icons/file.svg"), "utf8");
    expect(svg).toContain('viewBox="-8 -8 40 40"');
  });

  it("ships the license and notice files that Vite copies beside the artwork", () => {
    for (const file of ["LICENSE", "NOTICE.md", "THIRD-PARTY-NOTICES.md", "licenses"]) {
      expect(existsSync(path.resolve(packageDirectory, file)), file).toBe(true);
    }
  });

  it("resolves names, paths, extensions, languages, folders and light variants", () => {
    expect(resolveFileIconId(mappings, "README.md")).toBe("readme");
    expect(resolveFileIconId(mappings, "notes.md")).toBe("markdown");
    expect(resolveFileIconId(mappings, "types.D.TS")).toBe("typescript-def");
    expect(resolveFileIconId(mappings, "stencil.config.ts")).toBe("stencil");
    expect(
      resolveFileIconId(mappings, "babel-plugin-macrosrc.json", {
        relativePath: "app/.config/babel-plugin-macrosrc.json",
      }),
    ).toBe("babel");
    expect(resolveFileIconId(mappings, "babel-plugin-macrosrc.json")).toBe("json");
    expect(resolveFileIconId(mappings, "unknown.unknown", { languageId: "c" })).toBe("c");
    expect(
      resolveFileIconId(mappings, "unknown.unknown", { languageId: "c", appearance: "light" }),
    ).toBe("c_light");
    expect(resolveFileIconId(mappings, "main.ada", { appearance: "light" })).toBe("ada_light");
    expect(resolveFileIconId(mappings, "main.ada", { appearance: "dark" })).toBe("ada");
    expect(resolveFileIconId(mappings, "unknown.unknown")).toBe("file");

    expect(resolveFolderIconId(mappings, "src", false)).toBe("folder-src");
    expect(resolveFolderIconId(mappings, "src", true)).toBe("folder-src-open");
    expect(
      resolveFolderIconId(mappings, "workflows", false, { relativePath: ".github/workflows" }),
    ).toBe("folder-gh-workflows");
    expect(resolveFolderIconId(mappings, "unknown", false)).toBe("folder");
    expect(resolveFolderIconId(mappings, "unknown", true)).toBe("folder-open");
    expect(resolveFolderIconId(mappings, "workspace", true, { root: true })).toBe(
      "folder-root-open",
    );
  });

  it("pairs every named folder with its expanded variant", () => {
    const names = Object.keys(mappings.folderNames);
    expect(names.length).toBeGreaterThan(4000);
    for (const name of names) {
      expect(mappings.folderNamesExpanded[name]).toBe(mappings.folderNames[name] + "-open");
    }
  });

  it("rejects release metadata that breaks the rendering contract", () => {
    const withMetadata = (patch: Record<string, unknown>) => ({
      modernFileIcons: { version: "1.0.0", bleed: 0.25, fixedSizes: {}, ...patch },
    });
    expect(() => getModernFileIconsRendering({})).toThrow();
    expect(() => getModernFileIconsRendering(withMetadata({ version: "../1.0.0" }))).toThrow();
    expect(() => getModernFileIconsRendering(withMetadata({ bleed: 0.5 }))).toThrow();
    expect(() => getModernFileIconsRendering(withMetadata({ bleed: -0.1 }))).toThrow();
    expect(() => getModernFileIconsRendering(withMetadata({ fixedSizes: { a: 1.5 } }))).toThrow();
    expect(() => getModernFileIconsRendering(withMetadata({ fixedSizes: [] }))).toThrow();
  });
});
