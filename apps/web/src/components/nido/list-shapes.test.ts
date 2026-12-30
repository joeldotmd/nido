import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import {
  rememberedCount,
  rememberedRows,
  useRememberCount,
  useRememberRows,
  type RowShape,
} from "./list-shapes";

const rows: RowShape[] = [
  { depth: 0, arrow: "open", icon: true, length: 5 },
  { depth: 1, arrow: null, icon: true, length: 9 },
];

beforeEach(() => sessionStorage.clear());

it("restores rows for the same list and Nest and highlights only the current item", () => {
  renderHook(() => useRememberRows("nest", "explorer", rows, { key: "a/b.md", index: 1 }));
  expect(rememberedRows("nest", "explorer", "a/b.md")).toEqual({
    rows: [
      { ...rows[0], length: 8 },
      { ...rows[1], length: 12 },
    ],
    active: 1,
  });
  // Another page is open now, or none; another list and another Nest have their own rows.
  expect(rememberedRows("nest", "explorer", "c.md")?.active).toBeNull();
  expect(rememberedRows("nest", "explorer", null)?.active).toBeNull();
  expect(rememberedRows("nest", "pages", null)).toBeNull();
  expect(rememberedRows("other", "explorer", null)).toBeNull();
});

it("keeps file names and folder paths out of session storage", () => {
  renderHook(() => {
    useRememberRows("nest", "explorer", rows, { key: "a/b.md", index: 1 });
    useRememberCount("nest", "secret/folder", 3);
  });
  expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/b\.md|secret/);
});

it("keeps the previous rows while the list loads", () => {
  const { rerender } = renderHook(
    ({ shown }: { shown: RowShape[] | null }) => useRememberRows("nest", "explorer", shown, null),
    { initialProps: { shown: rows as RowShape[] | null } },
  );
  rerender({ shown: null });
  expect(rememberedRows("nest", "explorer", null)?.rows).toHaveLength(2);
});

it("ignores invalid rows in session storage", () => {
  sessionStorage.setItem("nido.listRows.nest.explorer", '{"rows":[{"depth":-1}],"active":null}');
  expect(rememberedRows("nest", "explorer", null)).toBeNull();
});

it("keeps the last folder count while loading and saves zero for an empty folder", () => {
  const { rerender } = renderHook(
    ({ count }: { count: number | null }) => useRememberCount("nest", "folder", count),
    { initialProps: { count: 7 as number | null } },
  );
  expect(rememberedCount("nest", "folder")).toBe(7);
  rerender({ count: null });
  expect(rememberedCount("nest", "folder")).toBe(7);
  rerender({ count: 0 });
  expect(rememberedCount("nest", "folder")).toBe(0);
  expect(rememberedCount("nest", "elsewhere")).toBeNull();
});
