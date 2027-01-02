import { expect, test } from "bun:test";
import { dirname } from "node:path";
import { takeOwnerFromFolder } from "./folder-owner.js";

/** Only root can change owners, so these tests record the request instead. */
async function given(
  item: { owner: number; group: number } | null,
  folder: { owner: number; group: number },
) {
  const calls: unknown[][] = [];
  await takeOwnerFromFolder("/repo/src/new.ts", {
    describe: async (path) =>
      path === dirname("/repo/src/new.ts")
        ? { kind: "directory", ...folder }
        : item && { kind: "file", ...item },
    lchown: async (...call) => {
      calls.push(call);
    },
  });
  return calls;
}

test("gives a new item the owner and group of its folder", async () => {
  expect(await given({ owner: 0, group: 0 }, { owner: 501, group: 20 })).toEqual([
    ["/repo/src/new.ts", 501, 20],
  ]);
});

test("leaves the group alone when the owner already matches, and a missing item", async () => {
  expect(await given({ owner: 501, group: 7 }, { owner: 501, group: 20 })).toEqual([]);
  expect(await given(null, { owner: 501, group: 20 })).toEqual([]);
});

test("keeps the new item if its owner can't be changed", async () => {
  await takeOwnerFromFolder("/repo/new.ts", {
    describe: async (path) => ({ kind: "file", owner: path === "/repo" ? 501 : 0, group: 0 }),
    lchown: async () => {
      throw Object.assign(new Error("no"), { code: "EPERM" });
    },
  });
});
