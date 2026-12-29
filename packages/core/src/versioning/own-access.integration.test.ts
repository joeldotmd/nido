import { expect, test } from "bun:test";
import { canLockFolders } from "../testing/unreadable-folder.js";
import { ensureOwnFolder } from "./own-access.js";
import { rejection } from "./test-helpers.js";
import { systemAccountName } from "./versioning-errors.js";

// This test uses /usr because the other tests can only create folders owned by this account.
test.skipIf(!canLockFolders)("refuses a folder that belongs to another account", async () => {
  const error = await rejection(ensureOwnFolder("/usr", 0o755));
  expect(error).toMatchObject({ code: "write-denied", path: "/usr", account: systemAccountName() });
});
