import { isRecord } from "../../../../packages/ui/src/is-record.ts";

/** Rendering contract of the `modernFileIcons` key in the Modern File Icons release manifest. */
export type ModernFileIconsRendering = {
  version: string;
  /** Fraction of the icon size each SVG extends past its layout box, per side. */
  bleed: number;
  /** CSS pixel size, keyed by icon definition, for artwork drawn at a fixed size. */
  fixedSizes: Record<string, number>;
};

/** Manifest-relative directory holding the theme's SVGs (`./icons/<name>.svg`). */
export const MODERN_FILE_ICONS_ICON_DIRECTORY = "icons/";

/** Reads and validates the release metadata; throws if the pinned package breaks the contract. */
export function getModernFileIconsRendering(manifest: unknown): ModernFileIconsRendering {
  const metadata = isRecord(manifest) ? manifest.modernFileIcons : undefined;
  if (!isRecord(metadata)) throw new Error("Modern File Icons manifest has no modernFileIcons");

  const { version, bleed, fixedSizes } = metadata;
  // The version becomes part of the public asset path, so it must be a plain release number.
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Modern File Icons manifest has an invalid version");
  }
  if (typeof bleed !== "number" || !Number.isFinite(bleed) || bleed < 0 || bleed >= 0.5) {
    throw new Error("Modern File Icons manifest has an invalid bleed");
  }
  if (!isRecord(fixedSizes)) throw new Error("Modern File Icons manifest has invalid fixedSizes");

  const sizes: Record<string, number> = Object.create(null);
  for (const [iconId, size] of Object.entries(fixedSizes)) {
    if (typeof size !== "number" || !Number.isInteger(size) || size < 1) {
      throw new Error(`Modern File Icons manifest has an invalid fixed size: ${iconId}`);
    }
    sizes[iconId] = size;
  }
  return { version, bleed, fixedSizes: sizes };
}

/** Public directory, relative to Vite's base URL, for one release's artwork and notices. */
export function getModernFileIconsPublicDirectory(version: string): string {
  return `icon-themes/modern-file-icons/${version}`;
}
