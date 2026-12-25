import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { CHOSEN_ICONS_TIMEOUT_MS, useChosenIconsReady } from "./chosen-icons";
import { resetIconDrawingsForTests } from "@nido/ui";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const snapshot = {
  status: "ok",
  revision: "a".repeat(64),
  client: null,
  values: {
    ...DEFAULT_SETTING_VALUES,
    "appearance.iconOverrides": {
      "nido-default": { "ui.home": { library: "lucide", name: "House" } },
    },
  },
  sources: {
    ...DEFAULT_SETTING_SOURCES,
    "appearance.iconOverrides": "file",
  },
  issues: [],
} satisfies SettingsSnapshot;

const live: SettingsStreamState = { connection: "live", snapshot, ready: true };

afterEach(() => {
  resetIconDrawingsForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useChosenIconsReady", () => {
  it("is ready at once when every chosen icon is bundled", () => {
    const settings: SettingsStreamState = { connection: "offline", snapshot: null, ready: true };
    expect(renderHook(() => useChosenIconsReady(settings)).result.current).toBe(true);
  });

  it("waits for settings, then for the chosen icons' drawings", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
    );
    const connecting: SettingsStreamState = {
      connection: "connecting",
      snapshot: null,
      ready: false,
    };
    const { result, rerender } = renderHook((settings) => useChosenIconsReady(settings), {
      initialProps: connecting,
    });
    expect(result.current).toBe(false);

    rerender(live);
    expect(result.current).toBe(false);
    await act(async () => {
      answer(new Response(JSON.stringify({ name: "House", drawing: [["path", { d: "M1" }]] })));
    });
    expect(result.current).toBe(true);
  });

  it("stops waiting after the timeout and stays ready", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { result, rerender } = renderHook((settings) => useChosenIconsReady(settings), {
      initialProps: live,
    });
    expect(result.current).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(CHOSEN_ICONS_TIMEOUT_MS);
    });
    expect(result.current).toBe(true);

    rerender({ ...live, ready: false });
    expect(result.current).toBe(true);
  });
});
