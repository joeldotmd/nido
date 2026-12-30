import { afterEach, describe, expect, it, vi } from "vitest";
import { saveIconOverride, saveSettings, SettingsSaveError } from "./settings-api";

afterEach(() => {
  vi.restoreAllMocks();
});

function respond(status: number, body?: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response(body === undefined ? null : JSON.stringify(body), { status }),
    );
}

describe("saveSettings", () => {
  it("sends one set edit through PATCH /v1/settings as the web client", async () => {
    const fetchSpy = respond(200, {});
    await saveSettings({ "appearance.theme": "nido-dark" });
    expect(fetchSpy).toHaveBeenCalledWith("/v1/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"set":{"appearance.theme":"nido-dark"},"client":"web"}',
    });
  });

  it("sends unset alone, and set and unset together", async () => {
    const fetchSpy = respond(200, {});
    await saveSettings({}, ["appearance.iconOverrides"]);
    await saveSettings({ "appearance.theme": "nido-dark" }, ["appearance.iconOverrides"]);
    expect(fetchSpy.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"unset":["appearance.iconOverrides"],"client":"web"}',
      '{"set":{"appearance.theme":"nido-dark"},"unset":["appearance.iconOverrides"],"client":"web"}',
    ]);
  });

  it("passes on Core's message when it refuses the change", async () => {
    respond(409, {
      error: {
        code: "settings-file-invalid",
        message: "Missing comma on line 3, column 1. Fix settings.json first; nothing was changed.",
      },
    });
    await expect(saveSettings({ "appearance.theme": "nido-dark" })).rejects.toThrow(
      new SettingsSaveError(
        "Missing comma on line 3, column 1. Fix “settings.json” first. Nothing was changed.",
      ),
    );
  });

  it("says the API can't be reached when the request fails or the proxy has no API", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(saveSettings({ "appearance.theme": "nido-dark" })).rejects.toThrow(
      "Unable to connect to the server. Your change may not have been saved.",
    );
    vi.restoreAllMocks();
    respond(502);
    await expect(saveSettings({ "appearance.theme": "nido-dark" })).rejects.toThrow(
      "Unable to connect to the server. Your change may not have been saved.",
    );
  });

  it("names the status when the API refuses without a message", async () => {
    respond(415, { error: { code: "invalid-request" } });
    await expect(saveSettings({ "appearance.theme": "nido-dark" })).rejects.toThrow(
      "The server refused the change.",
    );
  });
});

describe("saveIconOverride", () => {
  it("sends one iconOverride entry, or null to reset it", async () => {
    const fetchSpy = respond(200, {});
    const icon = { library: "lucide", name: "House" } as const;
    await saveIconOverride({ theme: "nido-default", role: "ui.home", icon });
    await saveIconOverride({ theme: "nido-default", role: "ui.home", icon: null });
    expect(fetchSpy.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"iconOverride":{"theme":"nido-default","role":"ui.home","icon":{"library":"lucide","name":"House"}},"client":"web"}',
      '{"iconOverride":{"theme":"nido-default","role":"ui.home","icon":null},"client":"web"}',
    ]);
  });
});
