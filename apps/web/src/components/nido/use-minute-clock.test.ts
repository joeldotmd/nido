import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useClock, useMinuteClock } from "./use-minute-clock";

afterEach(() => {
  vi.useRealTimers();
});

describe("useMinuteClock", () => {
  it("reads the time again once a minute", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T12:00:00.000Z"));
    const { result } = renderHook(() => useMinuteClock());
    expect(result.current.toISOString()).toBe("2026-12-11T12:00:00.000Z");

    act(() => vi.advanceTimersByTime(59_000));
    expect(result.current.toISOString()).toBe("2026-12-11T12:00:00.000Z");
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current.toISOString()).toBe("2026-12-11T12:01:00.000Z");
  });
});

describe("useClock", () => {
  it("reads the time again at the step it's given, which may change", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T12:00:00.000Z"));
    const { result, rerender } = renderHook(({ step }) => useClock(step), {
      initialProps: { step: 1000 },
    });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.toISOString()).toBe("2026-12-11T12:00:01.000Z");

    rerender({ step: 60_000 });
    act(() => vi.advanceTimersByTime(59_000));
    expect(result.current.toISOString()).toBe("2026-12-11T12:00:01.000Z");
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.toISOString()).toBe("2026-12-11T12:01:01.000Z");
  });
});
