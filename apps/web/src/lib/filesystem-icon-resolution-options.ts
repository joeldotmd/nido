/** Optional filesystem context that can affect a theme's icon mapping. */
export type FilesystemIconResolutionOptions = {
  relativePath?: string;
  languageId?: string;
  appearance?: "light" | "dark";
  root?: boolean;
};
