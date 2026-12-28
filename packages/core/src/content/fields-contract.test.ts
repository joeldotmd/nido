import { describe, expect, test } from "bun:test";
import type * as Contract from "./fields-contract.js";
import type * as Core from "./index.js";
import type { PageWriteFailure } from "./page-edit/page-file-save.js";

/**
 * True when `A` and `B` are the same type, else false, which fails the type check below. Stricter
 * than each accepting the other's values: an optional key on one side only counts as a difference.
 */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// Each answer the contract writes out again, against Core's own.
const same: [
  Same<Contract.PageWriteFailure, PageWriteFailure>,
  Same<Contract.PageFieldsAt, Core.PageFieldsAt>,
  Same<Contract.PageFieldSaveOutcome, Core.PageFieldSaveOutcome>,
  Same<Contract.FieldChoiceInput, Core.FieldChoiceInput>,
  Same<Contract.PageFieldChange, Core.PageFieldChange>,
  Same<Contract.UnreadableChoice, Core.UnreadableChoice>,
  Same<Contract.PageFieldChangeRefusal, Core.PageFieldChangeRefusal>,
  Same<Contract.PageFieldChangeOutcome, Core.PageFieldChangeOutcome>,
  Same<Contract.PageCard, Core.PageCard>,
  Same<Contract.CollectionItem, Core.CollectionItem>,
  Same<Contract.CollectionViewRun, Core.CollectionViewRun>,
  Same<Contract.CollectionViewInput, Core.CollectionViewInput>,
  Same<Contract.ViewSettings, Core.ViewSettings>,
  Same<Contract.CollectionChange, Core.CollectionChange>,
  Same<Contract.CollectionChangeRefusal, Core.CollectionChangeRefusal>,
  Same<Contract.SkippedItem, Core.SkippedItem>,
  Same<Contract.SkippedBlockPage, Core.SkippedBlockPage>,
  Same<Contract.CollectionBlockUpdate, Core.CollectionBlockUpdate>,
] = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];

describe("the fields contract", () => {
  test("writes out each answer as Core has it", () => {
    expect(same.every(Boolean)).toBe(true);
  });
});
