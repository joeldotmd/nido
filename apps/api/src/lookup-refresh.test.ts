import { describe, expect, test } from "bun:test";
import type { RegisteredNest } from "@nido/core";
import { createLookupRefresh } from "./lookup-refresh.js";

const nest = (id: string): RegisteredNest => ({
  id,
  slug: id,
  path: `/nests/${id}`,
  rootPath: `/nests/${id}`,
});

describe("a refresh for lookups", () => {
  test("is shared by lookups in one Nest at the same time, and runs again after", async () => {
    const refreshed: string[] = [];
    const finish = new Map<string, () => void>();
    const refresh = createLookupRefresh(async (rootPath) => {
      refreshed.push(rootPath);
      await new Promise<void>((resolve) => finish.set(rootPath, resolve));
    });
    const first = refresh(nest("a"));
    const second = refresh(nest("a"));
    expect(second).toBe(first);
    void refresh(nest("b"));
    expect(refreshed).toEqual(["/nests/a", "/nests/b"]);

    finish.get("/nests/a")!();
    await first;
    void refresh(nest("a"));
    expect(refreshed).toEqual(["/nests/a", "/nests/b", "/nests/a"]);
  });
});
