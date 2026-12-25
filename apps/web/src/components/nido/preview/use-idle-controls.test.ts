import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useIdleControls } from "./use-idle-controls";

describe("useIdleControls", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hides after the delay without input, and shows again on input", () => {
    const { result } = renderHook(() => useIdleControls({ enabled: true, delayMs: 2000 }));
    expect(result.current.shown).toBe(true);
    act(() => vi.advanceTimersByTime(1500));
    act(() => result.current.poke());
    act(() => vi.advanceTimersByTime(1500));
    expect(result.current.shown).toBe(true);
    act(() => vi.advanceTimersByTime(500));
    expect(result.current.shown).toBe(false);
    act(() => result.current.poke());
    expect(result.current.shown).toBe(true);
  });

  it("stays while anything holds it", () => {
    const { result } = renderHook(() => useIdleControls({ enabled: true, delayMs: 2000 }));
    act(() => result.current.hold("focus", true));
    act(() => result.current.hold("hover", true));
    act(() => result.current.hold("hover", false));
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.shown).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.shown).toBe(true);
    act(() => result.current.hold("focus", false));
    act(() => vi.advanceTimersByTime(2000));
    expect(result.current.shown).toBe(false);
  });

  it("toggles at once, as a tap does", () => {
    const { result } = renderHook(() => useIdleControls({ enabled: true, delayMs: 2000 }));
    act(() => result.current.toggle());
    expect(result.current.shown).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.shown).toBe(true);
  });

  it("always shows when disabled", () => {
    const { result } = renderHook(() => useIdleControls({ enabled: false, delayMs: 2000 }));
    act(() => vi.advanceTimersByTime(5000));
    act(() => result.current.toggle());
    expect(result.current.shown).toBe(true);
  });
});
