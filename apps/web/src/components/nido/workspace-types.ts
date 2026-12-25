import type { ActivityContextId } from "@nido/core/setting-choices";

export type NidoContentKind =
  "page" | "project" | "container" | "file" | "reference" | "repository";

export type ProviderObjectKind =
  "google-docs" | "google-sheets" | "google-slides" | "google-drive" | "github" | "dropbox";

/** A context on the activity bar: which list the left panel shows. */
export type ActivityContext = ActivityContextId;
export type LayoutMode = "grid" | "list";
