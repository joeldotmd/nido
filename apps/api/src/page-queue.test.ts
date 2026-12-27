import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import type { RegisteredNest } from "@nido/core";
import { createPageQueue, itemFolderKey, pageKey } from "./page-queue.js";

const root = resolve("/nests/home");
const nest: RegisteredNest = { id: "n1", slug: "home", path: root, rootPath: root };

describe("createPageQueue", () => {
  test("runs a key's writes in order, one that comes as another ends included", async () => {
    const queue = createPageQueue();
    const ran: string[] = [];
    let finish = () => {};
    const first = queue.queued("a", async () => void ran.push("first"));
    const second = queue.queued("a", () => new Promise<void>((resolve) => (finish = resolve)));
    await first;
    // Another key doesn't wait. By the time it ends, the first write has left the queue.
    await queue.queued("b", async () => void ran.push("other"));
    const third = queue.queued("a", async () => void ran.push("third"));
    // By now a third that didn't wait for the second would have run.
    await queue.queued("b", async () => void ran.push("other again"));
    expect(ran).toEqual(["first", "other", "other again"]);
    finish();
    await Promise.all([second, third]);
    expect(ran).toEqual(["first", "other", "other again", "third"]);
  });
});

describe("itemFolderKey", () => {
  test("is the key of the page folder a page is an item of", () => {
    expect(itemFolderKey(nest, "Tasks/fix-login.md")).toBe(pageKey(nest, "Tasks"));
    expect(itemFolderKey(nest, "Tasks/trip")).toBe(pageKey(nest, "Tasks/page.md"));
    expect(itemFolderKey(nest, "Tasks/trip/page.md")).toBe(pageKey(nest, "Tasks"));
    expect(itemFolderKey(nest, "Trip")).toBe(pageKey(nest, "."));
  });

  test("is null for the Nest's own page", () => {
    expect(itemFolderKey(nest, "page.md")).toBeNull();
    expect(itemFolderKey(nest, ".")).toBeNull();
  });
});
