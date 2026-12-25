import type {
  AudioDetails,
  EnsuredItemId,
  ItemDetails,
  ItemListing,
  ItemSummary,
  NameSearchResult,
  NestSummary,
  PageDocument,
  PageGroup,
  ProjectList,
  TextRead,
  VideoCaptions,
} from "@nido/core/content-contract";
import {
  type Guard,
  isAudioDetails,
  isEnsuredItemId,
  isItemDetails,
  isItemListing,
  isItemSummary,
  isNameSearchResult,
  isNestList,
  isNestSummary,
  isPageDocument,
  isPageGroups,
  isProjectList,
  isString,
  isTextRead,
  isTrashList,
  isVideoCaptions,
  type TrashList,
} from "@/api/api-guards";
import { isRecord } from "@nido/ui";
import answers from "./demo-answers.json";

/** One answer with the peek off and one with it on. */
export type PerPeek<T> = { shown: T; withHidden: T };

/**
 * What the API answered for the `demo` sample Home, written by `bun run demo-answers`
 * (`apps/api/scripts/generate-demo-answers.ts`). Keyed by Nest-relative path, item ID or searched
 * name.
 */
export type DemoAnswers = {
  nests: { nests: NestSummary[] };
  nest: NestSummary;
  listings: PerPeek<Record<string, ItemListing>>;
  /** The listings with `pagesOnly`, as the Pages sidebar asks for them. */
  pageListings: PerPeek<Record<string, ItemListing>>;
  byPath: Record<string, ItemSummary>;
  byId: Record<string, ItemDetails>;
  identified: Record<string, EnsuredItemId>;
  projects: PerPeek<ProjectList>;
  pages: PerPeek<{ groups: PageGroup[] }>;
  /** The Nest's trash: empty, as the sample has nothing trashed. */
  trash: TrashList;
  search: PerPeek<Record<string, NameSearchResult>>;
  /** The searches with `pagesOnly`. */
  pageSearch: PerPeek<Record<string, NameSearchResult>>;
  text: Record<string, TextRead>;
  /** Every Page, Page folder and Markdown file, by its own path. */
  documents: Record<string, PageDocument>;
  /** Every video's captions file, or null, by the video's path. */
  captions: Record<string, VideoCaptions>;
  /** Every audio file's details, by its path. */
  audioDetails: Record<string, AudioDetails>;
  /** The file names under `raw/`, by the path they answer for. */
  raw: Record<string, string>;
  /** The cover images' file names under `raw/`, by the audio file's path. */
  covers: Record<string, string>;
};

const recordOf =
  <T>(guard: Guard<T>): Guard<Record<string, T>> =>
  (value): value is Record<string, T> =>
    isRecord(value) && Object.values(value).every(guard);

const perPeek =
  <T>(guard: Guard<T>): Guard<PerPeek<T>> =>
  (value): value is PerPeek<T> =>
    isRecord(value) && guard(value.shown) && guard(value.withHidden);

function isDemoAnswers(value: unknown): value is DemoAnswers {
  return (
    isRecord(value) &&
    isNestList(value.nests) &&
    isNestSummary(value.nest) &&
    perPeek(recordOf(isItemListing))(value.listings) &&
    perPeek(recordOf(isItemListing))(value.pageListings) &&
    recordOf(isItemSummary)(value.byPath) &&
    recordOf(isItemDetails)(value.byId) &&
    recordOf(isEnsuredItemId)(value.identified) &&
    perPeek(isProjectList)(value.projects) &&
    perPeek(isPageGroups)(value.pages) &&
    isTrashList(value.trash) &&
    perPeek(recordOf(isNameSearchResult))(value.search) &&
    perPeek(recordOf(isNameSearchResult))(value.pageSearch) &&
    recordOf(isTextRead)(value.text) &&
    recordOf(isPageDocument)(value.documents) &&
    recordOf(isVideoCaptions)(value.captions) &&
    recordOf(isAudioDetails)(value.audioDetails) &&
    recordOf(isString)(value.raw) &&
    recordOf(isString)(value.covers)
  );
}

/**
 * Checks the recorded answers with the client's own guards: a JSON import types each string as
 * `string`, wider than the contract's unions.
 */
function loadDemoAnswers(value: unknown): DemoAnswers {
  if (!isDemoAnswers(value)) {
    throw new Error("Unable to load the demo answers. Run `bun run demo-answers` to rewrite them.");
  }
  return value;
}

export const demoAnswers = loadDemoAnswers(answers);
