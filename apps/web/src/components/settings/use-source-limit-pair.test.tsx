import type { SettingsSnapshot } from "@nido/core/settings-contract";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as settingsApi from "@/settings/settings-api";
import { SettingsContext } from "@/settings/settings-context";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { SourceLimitPairProvider, useSourceLimitPair } from "./use-source-limit-pair";

const WARN = "source.warnAboveMB";
const DOWNLOAD = "source.downloadOnlyAboveMB";

const snapshotWith = (warn: number, download: number): SettingsSnapshot => ({
  status: "ok",
  revision: `${warn}-${download}`.padEnd(64, "0"),
  client: "web",
  values: { ...DEFAULT_SETTING_VALUES, [WARN]: warn, [DOWNLOAD]: download },
  sources: DEFAULT_SETTING_SOURCES,
  issues: [],
});

/** Saves that answer when the test says, in order. */
function controlledSaves() {
  const sent: object[] = [];
  const answers: { resolve(): void; reject(error: Error): void }[] = [];
  vi.spyOn(settingsApi, "saveSettings").mockImplementation(
    (set) =>
      new Promise<void>((resolve, reject) => {
        sent.push(set);
        answers.push({ resolve, reject });
      }),
  );
  return { sent, answers };
}

function renderPair() {
  let snapshot = snapshotWith(5, 50);
  let connection: "live" | "offline" = "live";
  let page = "editor";
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SettingsContext.Provider value={{ connection, snapshot, ready: true }}>
      <SourceLimitPairProvider page={page}>{children}</SourceLimitPairProvider>
    </SettingsContext.Provider>
  );
  const hook = renderHook(() => useSourceLimitPair()!, { wrapper });
  return {
    pair: () => hook.result.current,
    stream(next: SettingsSnapshot) {
      snapshot = next;
      hook.rerender();
    },
    goOffline() {
      connection = "offline";
      hook.rerender();
    },
    showPage(next: string) {
      page = next;
      hook.rerender();
    },
  };
}

const leave = async (
  pair: ReturnType<typeof renderPair>["pair"],
  key: typeof WARN | typeof DOWNLOAD,
  text: string,
) => {
  act(() => pair().type(key, text));
  let done: Promise<void> = Promise.resolve();
  act(() => {
    done = pair().commit(key);
  });
  return done;
};

afterEach(() => vi.restoreAllMocks());

describe("useSourceLimitPair", () => {
  it("counts a queued save's value when a snapshot comes while it's on its way", async () => {
    const { sent, answers } = controlledSaves();
    const { pair, stream } = renderPair();
    void leave(pair, WARN, "30");
    const second = leave(pair, DOWNLOAD, "40");
    await act(async () => answers[0]!.resolve());
    // The stream brings the first write while the second is on its way.
    act(() => stream(snapshotWith(30, 50)));
    await act(async () => {
      answers[1]!.resolve();
      await second;
    });
    expect(sent).toEqual([{ [WARN]: 30 }, { [DOWNLOAD]: 40 }]);
    expect(pair().values).toEqual({ [WARN]: 30, [DOWNLOAD]: 40 });
    // A crossed warning is refused here, not sent.
    await act(async () => leave(pair, WARN, "45"));
    expect(sent).toHaveLength(2);
    expect(pair().problems[WARN]).toBe(
      "Warning limit too high.\nDownload-only limit: 40 MB\nEnter more than 0 MB and no more than 40 MB.",
    );
  });

  it("doesn't save what's typed after a field was left while a save was on its way", async () => {
    const { sent, answers } = controlledSaves();
    const { pair } = renderPair();
    void leave(pair, WARN, "2");
    const queued = leave(pair, DOWNLOAD, "40");
    act(() => pair().type(DOWNLOAD, "4"));
    await act(async () => {
      answers[0]!.resolve();
      await queued;
    });
    expect(sent).toEqual([{ [WARN]: 2 }]);
    expect(pair().drafts[DOWNLOAD]).toBe("4");
  });

  it("sends Enter, then leaving the field, once, even when the save fails", async () => {
    const { sent, answers } = controlledSaves();
    const { pair } = renderPair();
    const first = leave(pair, WARN, "12");
    act(() => void pair().commit(WARN));
    await act(async () => {
      answers[0]!.reject(new settingsApi.SettingsSaveError("Unable to connect to the server."));
      await first;
    });
    expect(sent).toEqual([{ [WARN]: 12 }]);
    expect(pair().problems[WARN]).toBe("Unable to connect to the server.");
  });

  it("says a failed save failed only on a field still holding what was sent", async () => {
    const { answers } = controlledSaves();
    const { pair } = renderPair();
    const first = leave(pair, WARN, "30");
    act(() => pair().type(WARN, "3"));
    await act(async () => {
      answers[0]!.reject(new settingsApi.SettingsSaveError("Unable to connect to the server."));
      await first;
    });
    expect(pair().problems[WARN]).toBeUndefined();
  });

  it("forgets a remembered value once a save puts the snapshot's own value back", async () => {
    const { answers } = controlledSaves();
    const { pair } = renderPair();
    const first = leave(pair, WARN, "30");
    await act(async () => {
      answers[0]!.resolve();
      await first;
    });
    expect(pair().values?.[WARN]).toBe(30);
    const second = leave(pair, WARN, "5");
    await act(async () => {
      answers[1]!.resolve();
      await second;
    });
    expect(pair().values?.[WARN]).toBe(5);
  });

  it("keeps the other field's failed-save message when that field isn't sent again", async () => {
    const { answers } = controlledSaves();
    const { pair } = renderPair();
    const first = leave(pair, WARN, "8");
    await act(async () => {
      answers[0]!.reject(new settingsApi.SettingsSaveError("Unable to connect to the server."));
      await first;
    });
    await act(async () => leave(pair, DOWNLOAD, ""));
    expect(pair().problems[WARN]).toBe("Unable to connect to the server.");
  });

  it("queues the same commit once while a save is on its way", async () => {
    const { sent, answers } = controlledSaves();
    const { pair } = renderPair();
    const first = leave(pair, WARN, "30");
    act(() => pair().type(DOWNLOAD, "40"));
    act(() => void pair().commit(DOWNLOAD));
    act(() => void pair().commit(DOWNLOAD));
    await act(async () => {
      answers[0]!.resolve();
      await first;
    });
    expect(sent).toEqual([{ [WARN]: 30 }, { [DOWNLOAD]: 40 }]);
  });

  it("says a queued commit wasn't saved when saving stopped while it waited", async () => {
    const { sent, answers } = controlledSaves();
    const { pair, goOffline } = renderPair();
    const first = leave(pair, WARN, "30");
    act(() => pair().type(DOWNLOAD, "40"));
    act(() => void pair().commit(DOWNLOAD));
    act(() => goOffline());
    await act(async () => {
      answers[0]!.resolve();
      await first;
      await Promise.resolve();
    });
    expect(sent).toEqual([{ [WARN]: 30 }]);
    expect(pair().problems[DOWNLOAD]).toBe("The setting couldn't be saved.");
  });

  it("still gives a queued commit's own error when saving stopped, if it had nothing to save", async () => {
    const { answers } = controlledSaves();
    const { pair, goOffline } = renderPair();
    const first = leave(pair, WARN, "30");
    act(() => pair().type(DOWNLOAD, ""));
    act(() => void pair().commit(DOWNLOAD));
    act(() => goOffline());
    await act(async () => {
      answers[0]!.resolve();
      await first;
      await Promise.resolve();
    });
    expect(pair().problems[DOWNLOAD]).toBe("Invalid number.\nEnter a number greater than 0.");
  });

  it("keeps a failed save's value and error across a visit to another page", async () => {
    const { answers } = controlledSaves();
    const { pair, showPage } = renderPair();
    const first = leave(pair, WARN, "12");
    act(() => showPage("general"));
    await act(async () => {
      answers[0]!.reject(new settingsApi.SettingsSaveError("Unable to connect to the server."));
      await first;
    });
    act(() => showPage("editor"));
    expect(pair().drafts[WARN]).toBe("12");
    expect(pair().problems[WARN]).toBe("Unable to connect to the server.");
    // Anything else not saved goes with the page, as for any field.
    act(() => pair().type(DOWNLOAD, "3"));
    act(() => showPage("general"));
    expect(pair().drafts[DOWNLOAD]).toBeUndefined();
  });

  it("marks every field a blocked queued save carried", async () => {
    const { answers } = controlledSaves();
    const { pair, goOffline } = renderPair();
    act(() => pair().type(WARN, "60"));
    const first = leave(pair, DOWNLOAD, "45");
    act(() => pair().type(WARN, "40"));
    act(() => void pair().commit(WARN));
    act(() => pair().type(DOWNLOAD, "45"));
    act(() => goOffline());
    await act(async () => {
      answers[0]!.reject(new settingsApi.SettingsSaveError("Unable to connect to the server."));
      await first;
      await Promise.resolve();
    });
    expect(Object.keys(pair().problems).sort()).toEqual([DOWNLOAD, WARN].sort());
  });
});
