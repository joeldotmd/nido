import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsContext } from "@/settings/settings-context";
import { useSettingChoice } from "./use-setting-choice";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";

const snapshot: SettingsSnapshot = {
  status: "ok",
  revision: "0".repeat(64),
  client: null,
  values: {
    ...DEFAULT_SETTING_VALUES,
  },
  sources: {
    ...DEFAULT_SETTING_SOURCES,
  },
  issues: [],
};

function wrapper({ children }: { children: ReactNode }) {
  return (
    <SettingsContext.Provider value={{ connection: "live", snapshot, ready: true }}>
      {children}
    </SettingsContext.Provider>
  );
}

const choiceOf = () =>
  renderHook(() => useSettingChoice("appearance.interfaceIconTheme", "nido-default"), { wrapper })
    .result;

afterEach(() => vi.unstubAllGlobals());

describe("useSettingChoice", () => {
  it("saves only its own key and shows the choice", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const result = choiceOf();
    await act(() => result.current.choose("nido-default"));
    expect(fetchMock).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"appearance.interfaceIconTheme":"nido-default"},"client":"web"}',
    });
    expect(result.current).toMatchObject({ shown: "nido-default", error: null });
  });

  it("shows a refused save's reason and goes back to the current value", async () => {
    const reason = "Fix “settings.json” first. Nothing was changed.";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { code: "settings-file-invalid", message: reason } }),
            {
              status: 409,
            },
          ),
      ),
    );
    const result = choiceOf();
    await act(() => result.current.choose("nido-default"));
    expect(result.current).toMatchObject({ shown: "nido-default", error: reason });
  });
});
