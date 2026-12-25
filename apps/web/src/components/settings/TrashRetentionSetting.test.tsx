import type { NidoSettings, SettingsSnapshot } from "@nido/core/settings-contract";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as settingsApi from "@/settings/settings-api";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";
import { DEFAULT_SETTING_SOURCES, DEFAULT_SETTING_VALUES } from "@/test/settings-defaults";
import { TrashRetentionSetting } from "./TrashRetentionSetting";

function state(
  retention: NidoSettings["trash.retention"],
  status: SettingsSnapshot["status"] = "ok",
): SettingsStreamState {
  const snapshot: SettingsSnapshot = {
    status,
    revision: "0".repeat(64),
    client: "web",
    values: { ...DEFAULT_SETTING_VALUES, "trash.retention": retention },
    sources: { ...DEFAULT_SETTING_SOURCES, "trash.retention": "file" },
    issues: [],
  };
  return { connection: "live", snapshot, ready: true };
}

/** The row on `retention`, with every save recorded and answered as the API would. */
function renderRow(
  retention: NidoSettings["trash.retention"],
  status?: SettingsSnapshot["status"],
) {
  const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  render(
    <SettingsContext.Provider value={state(retention, status)}>
      <TrashRetentionSetting />
    </SettingsContext.Provider>,
  );
  const saves = () =>
    fetch.mock.calls.map((call: unknown[]) => {
      const init: unknown = call[1];
      if (typeof init !== "object" || init === null || !("body" in init)) return null;
      return typeof init.body === "string" ? JSON.parse(init.body) : null;
    });
  return { fetch, saves };
}

function choose(field: string, option: string) {
  // A click with no pointer, as from the keyboard, opens a dropdown. The option is picked as a
  // mouse picks it: pressed on, then clicked.
  fireEvent.click(screen.getByRole("combobox", { name: field }));
  const item = within(document.body).getByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.click(item, { detail: 1 });
}

const amountField = () => screen.getByRole("spinbutton", { name: "Custom time" });
const saved = (retention: NidoSettings["trash.retention"]) => ({
  set: { "trash.retention": retention },
  client: "web",
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TrashRetentionSetting", () => {
  it("shows the saved named time and saves another one when picked", async () => {
    const { saves } = renderRow("30-days");
    expect(screen.getByRole("combobox", { name: "Time in trash" })).toHaveTextContent("30 days");
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    choose("Time in trash", "90 days");
    await waitFor(() => expect(saves()).toEqual([saved("90-days")]));
  });

  it("saves the time already chosen as a custom one when Custom is picked", async () => {
    const { saves } = renderRow("30-days");
    choose("Time in trash", "Custom");
    await waitFor(() => expect(saves()).toEqual([saved({ amount: 30, unit: "days" })]));
    expect(amountField()).toHaveValue(30);
    expect(screen.getByRole("combobox", { name: "Unit" })).toHaveTextContent("Days");
  });

  it("saves nothing when Custom is picked from Never until an amount is typed", async () => {
    const { saves } = renderRow("never");
    choose("Time in trash", "Custom");
    expect(amountField()).toHaveValue(null);
    expect(screen.getByRole("combobox", { name: "Unit" })).toHaveTextContent("Days");
    fireEvent.blur(amountField());
    expect(saves()).toEqual([]);
    fireEvent.change(amountField(), { target: { value: "14" } });
    fireEvent.keyDown(amountField(), { key: "Enter" });
    await waitFor(() => expect(saves()).toEqual([saved({ amount: 14, unit: "days" })]));
  });

  it("saves the amount on Enter and on leaving the field, never while typing", async () => {
    const { saves } = renderRow({ amount: 12, unit: "hours" });
    expect(screen.getByRole("combobox", { name: "Time in trash" })).toHaveTextContent("Custom");
    fireEvent.change(amountField(), { target: { value: "24" } });
    expect(saves()).toEqual([]);
    fireEvent.keyDown(amountField(), { key: "Enter" });
    await waitFor(() => expect(saves()).toEqual([saved({ amount: 24, unit: "hours" })]));
    fireEvent.change(amountField(), { target: { value: "36" } });
    fireEvent.blur(amountField());
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).toEqual(saved({ amount: 36, unit: "hours" }));
  });

  it("saves the unit when picked", async () => {
    const { saves } = renderRow({ amount: 12, unit: "hours" });
    choose("Unit", "Weeks");
    await waitFor(() => expect(saves()).toEqual([saved({ amount: 12, unit: "weeks" })]));
  });

  it.each([
    ["0", "Unable to save 0 hours: it must be from 1 to 999."],
    ["1000", "Unable to save 1000 hours: it must be from 1 to 999."],
    ["1.5", "Unable to save 1.5 hours: it must be a whole number."],
    ["", "Unable to save: enter a number."],
  ])("refuses the amount %j, says why and saves nothing", async (amount, notice) => {
    const { saves } = renderRow({ amount: 12, unit: "hours" });
    fireEvent.change(amountField(), { target: { value: amount } });
    fireEvent.keyDown(amountField(), { key: "Enter" });
    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    expect(saves()).toEqual([]);
  });

  it("names the setting when a save fails with no reason", async () => {
    renderRow("30-days");
    vi.spyOn(settingsApi, "saveSettings").mockRejectedValue(new Error("no answer"));
    choose("Time in trash", "90 days");
    expect(
      await screen.findByText(
        "Unable to save Time in trash: Nido couldn't confirm that the setting was saved.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the server's reason when a save is refused with one", async () => {
    renderRow("30-days");
    vi.spyOn(settingsApi, "saveSettings").mockRejectedValue(
      new settingsApi.SettingsSaveError("Unable to connect to the server. Nothing was saved."),
    );
    choose("Time in trash", "90 days");
    expect(
      await screen.findByText("Unable to connect to the server. Nothing was saved."),
    ).toBeInTheDocument();
  });

  it("disables every control while a broken settings.json blocks saving", () => {
    renderRow({ amount: 12, unit: "hours" }, "invalid");
    expect(screen.getByRole("combobox", { name: "Time in trash" })).toBeDisabled();
    expect(amountField()).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Unit" })).toBeDisabled();
  });
});
