import type { ItemSummary } from "@nido/core/content-contract";
import { describe, expect, it } from "vitest";
import {
  isPageDocument,
  isPageDocumentRead,
  isPageDocumentUnchanged,
  isApiErrorBody,
  isMovePreview,
  isUploadIncomplete,
  isUnfinishedTransfers,
  isItemListing,
  isItemSummary,
  isPageGroups,
  isNestChangeEvent,
  isTextRead,
  isTrashed,
  isTrashRestored,
  isVideoCaptions,
} from "./api-guards";

const item: ItemSummary = {
  kind: "file",
  name: "notes.txt",
  title: null,
  path: "inbox/notes.txt",
  id: null,
  role: null,
  size: 12,
  modifiedAt: "2026-10-01T10:00:00.000Z",
  createdAt: null,
  mediaType: "text/plain",
  modes: ["source"],
  preview: "text",
  canContain: false,
  repository: null,
  hidden: { gitIgnored: false, revealedBy: null },
  issues: [],
};

describe("API answer guards", () => {
  it("accepts an item summary and refuses one missing a field the Web app reads", () => {
    expect(isItemSummary(item)).toBe(true);
    expect(isItemSummary({ ...item, modes: "source" })).toBe(false);
    expect(isItemSummary({ ...item, id: undefined })).toBe(false);
  });

  it("checks every item in a listing and in each Pages group", () => {
    const listing = { parent: item, items: [item], hiddenCount: 0, revision: "r" };
    expect(isItemListing(listing)).toBe(true);
    expect(isItemListing({ ...listing, items: [item, { name: "x" }] })).toBe(false);
    const group = { groupPath: ".", groupName: "Personal", pages: [item] };
    expect(isPageGroups({ groups: [group] })).toBe(true);
    expect(isPageGroups({ groups: [{ ...group, pages: null }] })).toBe(false);
  });

  it("tells each kind of text answer apart", () => {
    const limits = { warnAboveBytes: 1, downloadOnlyAboveBytes: 2 };
    expect(isTextRead({ kind: "text", text: "hi", size: 2, revision: "r" })).toBe(true);
    expect(isTextRead({ kind: "large", size: 9, limits })).toBe(true);
    expect(isTextRead({ kind: "binary", size: 9 })).toBe(true);
    expect(isTextRead({ kind: "text", size: 2 })).toBe(false);
    expect(isTextRead({ kind: "other", size: 2 })).toBe(false);
  });

  it("accepts a video's captions file or none", () => {
    expect(isVideoCaptions({ path: "clips/holiday.vtt" })).toBe(true);
    expect(isVideoCaptions({ path: null })).toBe(true);
    expect(isVideoCaptions({})).toBe(false);
  });

  it("accepts each change event and refuses one missing its paths", () => {
    expect(isNestChangeEvent({ type: "folder-changed", path: "notes" })).toBe(true);
    expect(isNestChangeEvent({ type: "item-changed", path: "a.md", id: null })).toBe(true);
    expect(isNestChangeEvent({ type: "moved", id: "i", fromPath: "a.md", path: "b.md" })).toBe(
      true,
    );
    expect(isNestChangeEvent({ type: "deleted", path: "a.md", id: "i" })).toBe(true);
    expect(isNestChangeEvent({ type: "reset" })).toBe(true);
    expect(isNestChangeEvent({ type: "trash-changed" })).toBe(true);
    expect(isNestChangeEvent({ type: "moved", id: "i", path: "b.md" })).toBe(false);
    expect(isNestChangeEvent({ type: "item-changed", path: "a.md" })).toBe(false);
    expect(isNestChangeEvent({ type: "renamed", path: "a.md" })).toBe(false);
  });

  it("accepts an error answer only with a code", () => {
    expect(isApiErrorBody({ error: { code: "not-found", message: "Gone." } })).toBe(true);
    expect(isApiErrorBody({ error: { message: "Gone." } })).toBe(false);
    expect(isApiErrorBody("Bad Gateway")).toBe(false);
  });

  it("needs a Page document's metadata issues, which Page mode reads, and the file's text", () => {
    const document = {
      schema: "nido.page-document.v1",
      revision: "r",
      text: "",
      bom: false,
      writable: true,
      blocks: [],
    };
    const metadata = { role: null, issues: [] };
    expect(isPageDocument({ ...document, metadata })).toBe(true);
    expect(isPageDocument(document)).toBe(false);
    expect(isPageDocument({ ...document, metadata: { role: null } })).toBe(false);
    for (const missing of ["text", "bom", "writable"] as const) {
      const { [missing]: _, ...without } = document;
      expect(isPageDocument({ ...without, metadata }), missing).toBe(false);
    }
  });

  it('takes "unchanged" for a read that named the revision, and the document otherwise', () => {
    const unchanged = { schema: "nido.page-document.v1", unchanged: true, revision: "abc" };
    expect(isPageDocumentUnchanged(unchanged)).toBe(true);
    expect(isPageDocumentUnchanged({ ...unchanged, unchanged: false })).toBe(false);
    expect(isPageDocumentUnchanged({ ...unchanged, revision: 1 })).toBe(false);
    expect(isPageDocumentUnchanged({ ...unchanged, schema: "other" })).toBe(false);
    expect(isPageDocumentRead(unchanged)).toBe(true);
    expect(isPageDocumentRead({ ...unchanged, unchanged: false })).toBe(false);
    expect(isPageDocument(unchanged)).toBe(false);
  });

  it("checks the path of a skipped upload before showing it", () => {
    const item = { name: "photos", reason: "folder-in-place" };
    expect(isUploadIncomplete({ items: [], failed: [item] })).toBe(true);
    expect(isUploadIncomplete({ items: [], failed: [{ ...item, path: "docs/photos/a" }] })).toBe(
      true,
    );
    expect(isUploadIncomplete({ items: [], failed: [{ ...item, path: 5 }] })).toBe(false);
  });

  it("needs a running move's counts and each conflict's fields, which Rename reads", () => {
    const move = { id: "m", from: "notes.md", to: "meeting-notes.md" };
    const progress = {
      stage: "updating-links",
      entries: { total: 1, copied: 1, removed: 1 },
      linkFiles: { total: 3, done: 1 },
    };
    expect(isMovePreview({ ...move, state: "running", progress })).toBe(true);
    expect(isMovePreview({ ...move, state: "running", progress: null })).toBe(true);
    expect(isMovePreview({ ...move, state: "running", progress: { stage: "copying" } })).toBe(
      false,
    );
    expect(
      isMovePreview({ ...move, state: "running", progress: { ...progress, linkFiles: {} } }),
    ).toBe(false);
    const conflict = { code: "target-exists", message: "taken", path: "meeting-notes.md" };
    expect(isMovePreview({ ...move, state: "blocked", conflicts: [conflict] })).toBe(true);
    expect(isMovePreview({ ...move, state: "blocked", conflicts: [{ code: "x" }] })).toBe(false);
    expect(
      isMovePreview({ ...move, state: "blocked", conflicts: [{ ...conflict, reason: 42 }] }),
    ).toBe(false);
    // A Replace's item in the trash needs what restores it.
    const links = { links: "", unfixed: [] };
    const replaced = { id: "e", name: "meeting-notes.md", kind: "file", path: "meeting-notes.md" };
    expect(isMovePreview({ ...move, state: "complete", links, replaced })).toBe(true);
    expect(isMovePreview({ ...move, state: "complete", links, replaced: "meeting-notes.md" })).toBe(
      false,
    );
  });

  it("needs each unfinished move's paths and recovery, and a running one's counts", () => {
    const transfer = {
      id: "t",
      operation: "move",
      sourcePath: "notes.md",
      targetPath: "archive/notes.md",
      startedAt: "2026-11-24T09:30:00.000Z",
      recovery: "finish",
      running: false,
    };
    const unreadable = [{ id: "u", path: ".nido/transactions/transfers/u.json", message: "Bad." }];
    expect(isUnfinishedTransfers({ transfers: [transfer], unreadable })).toBe(true);
    expect(
      isUnfinishedTransfers({
        transfers: [{ ...transfer, running: true, progress: null }],
        unreadable: [],
      }),
    ).toBe(true);
    expect(
      isUnfinishedTransfers({
        transfers: [{ ...transfer, running: true, progress: { stage: "copying" } }],
        unreadable: [],
      }),
    ).toBe(false);
    expect(
      isUnfinishedTransfers({ transfers: [{ ...transfer, recovery: "redo" }], unreadable: [] }),
    ).toBe(false);
    expect(isUnfinishedTransfers({ transfers: [], unreadable: [{ id: "u" }] })).toBe(false);
  });

  it("needs the entry a move to trash or a Replace gave, which Undo restores", () => {
    const entry = { id: "e1", name: "notes.txt", path: "inbox/notes.txt", kind: "file" };
    expect(isTrashed({ status: "trashed", nestId: "n", entry })).toBe(true);
    expect(isTrashed({ status: "trashed", nestId: "n", entry: { ...entry, path: null } })).toBe(
      false,
    );
    const restored = { status: "restored", path: "inbox/notes.txt", beside: false, changeId: null };
    expect(isTrashRestored({ ...restored, replaced: null })).toBe(true);
    expect(isTrashRestored({ ...restored, replaced: null, changeId: 1 })).toBe(false);
    expect(isTrashRestored({ ...restored, replaced: entry })).toBe(true);
    expect(isTrashRestored({ ...restored, replaced: { ...entry, kind: "box" } })).toBe(false);
    expect(isTrashRestored(restored)).toBe(false);
  });
});
