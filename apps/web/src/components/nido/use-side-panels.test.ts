import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useSidePanels } from "./use-side-panels";

afterEach(() => localStorage.clear());

it("keeps the same panel open on its new side after the window widens", () => {
  const { result, rerender } = renderHook(useSidePanels, { initialProps: true });
  const open = () => [result.current.left.open, result.current.right.open];
  const widths = () => [result.current.left.width, result.current.right.width];
  const before = widths();
  expect(open()).toEqual([true, false]);

  rerender(false);
  expect(open()).toEqual([false, false]);
  act(() => result.current.switchSides(false));
  expect(open()).toEqual([false, false]);
  rerender(true);
  expect(open()).toEqual([false, true]);
  expect(widths()).toEqual(before.toReversed());

  rerender(false);
  act(() => result.current.right.setOpen(true));
  act(() => result.current.switchSides(false));
  expect(open()).toEqual([true, false]);
  rerender(true);
  expect(open()).toEqual([true, false]);
  expect(widths()).toEqual(before);
});

it.each([true, false])("keeps hidden Details closed on the left (beside: %s)", (beside) => {
  const { result, rerender } = renderHook(useSidePanels, { initialProps: true });
  act(() => result.current.right.setOpen(true));
  rerender(beside);
  act(() => result.current.switchSides(true));
  rerender(true);
  expect([result.current.left.open, result.current.right.open]).toEqual([false, true]);
});
