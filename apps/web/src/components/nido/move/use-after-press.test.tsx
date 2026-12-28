import { act, cleanup, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useAfterPress } from "./use-after-press";

const first = { key: 1 };
const second = { key: 2 };
const start = (value: object | null) =>
  renderHook(({ value }: { value: object | null }) => useAfterPress(value), {
    initialProps: { value },
  });

describe("useAfterPress", () => {
  afterEach(cleanup);

  it("returns the value at once when nothing is pressed", () => {
    const { result, rerender } = start(null);
    rerender({ value: first });
    expect(result.current).toBe(first);
  });

  it("returns null during a press and shows the new value after the release event", async () => {
    const { result, rerender } = start(null);
    fireEvent.pointerDown(document.body, { buttons: 1 });
    rerender({ value: first });
    fireEvent.pointerMove(document.body, { buttons: 1 });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current).toBeNull();
    fireEvent.pointerUp(document.body);
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(first));
  });

  it("detects a missed release when the pointer moves with no buttons down", async () => {
    const { result, rerender } = start(null);
    fireEvent.pointerDown(document.body, { buttons: 1 });
    rerender({ value: first });
    fireEvent.pointerMove(document.body, { buttons: 0 });
    await waitFor(() => expect(result.current).toBe(first));
  });

  it("keeps the current value visible during a press and accepts the next value after release", async () => {
    const { result, rerender } = start(first);
    fireEvent.pointerDown(document.body, { buttons: 1 });
    expect(result.current).toBe(first);
    fireEvent.pointerUp(document.body);
    rerender({ value: second });
    await waitFor(() => expect(result.current).toBe(second));
  });
});
