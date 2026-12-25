import { useMediaQuery } from "./use-media-query";

/** Only an app window gets Ctrl+W and Ctrl+Tab: in a browser tab the browser keeps them. */
const APP_WINDOW = "(display-mode: standalone)";

export function useAppWindow(): boolean {
  return useMediaQuery(APP_WINDOW);
}
