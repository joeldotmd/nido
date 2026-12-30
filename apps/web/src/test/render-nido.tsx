import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { createNidoQueryClient } from "@/api/query-client";
import { AppearanceProvider } from "@/appearance/AppearanceProvider";
import { TooltipProvider, isColorThemeChoice, Toaster } from "@nido/ui";
import { createNidoRouter } from "@/routes/router";
import { SettingsContext } from "@/settings/settings-context";
import type { SettingsStreamState } from "@/settings/settings-stream";

// Allow extra time only for the first page because loading the whole app can exceed 10s on busy
// runners.
export const firstPage = { timeout: 20_000 };
// A test that waits for `firstPage` needs room beyond the 30s default, more so with several.
export const firstPageTest = { timeout: 45_000 };

/**
 * Renders the app's pages and toasts at `address`, in memory. With `settings`, the pages see that
 * settings state and its theme, and `setSettings` swaps it as a settings stream would.
 * `queryClient` is the page's own. Set `basepath` to test an app served
 * under a path such as `/demo`.
 */
export function renderNido(address: string, settings?: SettingsStreamState, basepath?: string) {
  const router = createNidoRouter({
    basepath,
    history: createMemoryHistory({ initialEntries: [address] }),
  });
  const queryClient = createNidoQueryClient();
  // A failed read is retried at once, not after 1s and then 2s, so its test doesn't spend its time
  // limit waiting.
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, retryDelay: 0 } });
  const tree = (state?: SettingsStreamState) => {
    const pages = (
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    );
    if (!state) return pages;
    const themeId = state.snapshot?.values["appearance.theme"];
    return (
      <SettingsContext.Provider value={state}>
        <AppearanceProvider
          theme={themeId !== undefined && isColorThemeChoice(themeId) ? themeId : undefined}
        >
          {pages}
        </AppearanceProvider>
      </SettingsContext.Provider>
    );
  };
  const view = render(tree(settings));
  return Object.assign(router, {
    queryClient,
    setSettings: (state: SettingsStreamState) => view.rerender(tree(state)),
  });
}
