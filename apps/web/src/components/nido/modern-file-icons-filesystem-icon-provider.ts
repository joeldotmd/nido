import manifest from "modern-file-icons/manifest.json";
import unknownFileIconSrc from "@/assets/file-icons/unknown-file.svg";
import {
  getModernFileIconsPublicDirectory,
  getModernFileIconsRendering,
  MODERN_FILE_ICONS_ICON_DIRECTORY,
} from "@/lib/modern-file-icons-manifest";
import {
  getIconThemeMappings,
  resolveFileIconId,
  resolveFolderIconId,
  resolveIconAssetPath,
} from "@/lib/vscode-icon-theme-manifest";
import type { FilesystemIconProvider, ResolvedIcon } from "./icon-provider-types";

const mappings = getIconThemeMappings(manifest);
const rendering = getModernFileIconsRendering(manifest);
// Vite copies the pinned release's artwork and notices here (see vite.config.ts), so icons load offline.
export const modernFileIconsAssetBase = `${import.meta.env.BASE_URL}${getModernFileIconsPublicDirectory(rendering.version)}/`;

function modernFileIcon(iconId: string | null): ResolvedIcon | null {
  const assetPath = iconId
    ? resolveIconAssetPath(manifest, iconId, MODERN_FILE_ICONS_ICON_DIRECTORY)
    : null;
  if (!iconId || !assetPath) return null;
  const fixedSize = rendering.fixedSizes[iconId];
  return {
    type: "image",
    src: modernFileIconsAssetBase + assetPath,
    bleed: rendering.bleed,
    ...(fixedSize ? { fixedSize } : {}),
  };
}

/**
 * For a type the theme doesn't know: the theme's default file icon without its question mark, in
 * the same color (`assets/file-icons/NOTICE.md`). Like the default, it has no light variant.
 */
const unknownFileIcon: ResolvedIcon = {
  type: "image",
  src: unknownFileIconSrc,
  bleed: rendering.bleed,
};

export const modernFileIconsFilesystemIconProvider: FilesystemIconProvider = {
  resolveFile(name, options) {
    const iconId = resolveFileIconId(mappings, name, options);
    const unknown = iconId === resolveFileIconId(mappings, "", { appearance: options?.appearance });
    return (unknown ? null : modernFileIcon(iconId)) ?? unknownFileIcon;
  },
  resolveFolder(name, expanded, options) {
    // Null leaves the folder to the semantic provider's generic folder.
    return modernFileIcon(resolveFolderIconId(mappings, name, expanded, options));
  },
};
