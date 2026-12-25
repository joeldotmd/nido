import type { NidoContentKind, ProviderObjectKind } from "./workspace-types";
import type { FilesystemIconResolutionOptions } from "@/lib/filesystem-icon-resolution-options";
import type { IconRoleId } from "@nido/core/icon-roles";

export type ResolvedIcon =
  | { type: "role"; icon: IconRoleId }
  | {
      type: "image";
      src: string;
      /** Fraction of the drawn size the image extends past its layout box per side. */
      bleed?: number;
      /** CSS pixel size the artwork is drawn at, from the layout box's top-left. */
      fixedSize?: number;
    }
  | { type: "svg"; viewBox: string; path: string; color?: string };

export type FilesystemIconProvider = {
  resolveFile(name: string, options?: FilesystemIconResolutionOptions): ResolvedIcon;
  resolveFolder(
    name: string,
    expanded: boolean,
    options?: FilesystemIconResolutionOptions,
  ): ResolvedIcon | null;
};

export type SemanticContentKind = Exclude<NidoContentKind, "file">;

export type SemanticIconProvider = {
  resolve(kind: SemanticContentKind, options: { expanded: boolean }): ResolvedIcon;
};

export type ProviderBrandIconProvider = {
  resolve(provider: ProviderObjectKind): ResolvedIcon;
};

export type IconProviderSet = {
  filesystem: FilesystemIconProvider;
  semantic: SemanticIconProvider;
  providerBrand: ProviderBrandIconProvider;
};
