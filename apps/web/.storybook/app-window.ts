/**
 * A story's `beforeEach` for Nido in an app window: only `(display-mode: standalone)` is made to
 * match. Its cleanup puts the browser's `matchMedia` back.
 */
export function inAppWindow() {
  const browserMatchMedia = window.matchMedia;
  const appWindow: MediaQueryList = {
    matches: true,
    media: "(display-mode: standalone)",
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  };
  window.matchMedia = (query: string) =>
    query === appWindow.media ? appWindow : browserMatchMedia.call(window, query);
  return () => {
    window.matchMedia = browserMatchMedia;
  };
}
