import { expect, test } from "bun:test";
import { PageRenameError } from "@nido/core";
import { renameError } from "./rename-error.js";

test("distinguishes restored, saved, and unknown titles after a failed move", async () => {
  const error = new PageRenameError("move-failed", "Unable to rename `garden`: EIO");
  const message = async () => (await renameError("/nest/garden", error)).message;
  expect(await message()).toBe(
    "Unable to rename `/nest/garden`: the folder move didn't finish. Check the page's title and location before trying again.",
  );
  error.savedTitle = "old";
  expect(await message()).toBe(
    "Unable to rename `/nest/garden`: the folder couldn't be moved. The original title was restored. Tell the user which page you couldn't rename.",
  );
  error.savedTitle = "new";
  expect(await message()).toBe(
    "Unable to rename `/nest/garden`: the new title was saved, but the folder move stopped before it was complete. Use `list_unfinished_transfers` to find the move.",
  );
});
