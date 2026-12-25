import type { Decorator } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { apiConnection, type ApiConnectionState } from "@/api/api-connection";
import { ChosenIconsProvider } from "@/components/icons/ChosenIconsProvider";
import { SettingsBlockBanner } from "@/components/settings/SettingsBlockBanner";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";

/**
 * The settings state, with the window's banner above the story, as in the Settings window. Icons
 * follow the state's chosen icons.
 */
export function withSettings(state: SettingsStreamState): Decorator {
  return (Story) => (
    <SettingsContext.Provider value={state}>
      <ChosenIconsProvider>
        <SettingsBlockBanner className="pb-3">
          <Story />
        </SettingsBlockBanner>
      </ChosenIconsProvider>
    </SettingsContext.Provider>
  );
}

/** Replaces `fetch` for one story, so saving never reaches a real API. */
export function withFetch(respond: () => Promise<Response>) {
  return () => {
    const original = globalThis.fetch;
    globalThis.fetch = fn(respond);
    return () => {
      globalThis.fetch = original;
    };
  };
}

/**
 * Sets the page's connection for one story, as the page's ConnectionNotice reads it, and puts it
 * back after.
 */
export function withConnection(state: Exclude<ApiConnectionState, "connecting">) {
  return () => {
    const before = apiConnection.getState();
    apiConnection.report(state);
    return () => apiConnection.report(before === "connecting" ? "live" : before);
  };
}
