let loading: Promise<typeof import("./colorize")> | null = null;

/**
 * The colorizer, loaded once for every code block. Each `import()` call runs Vite's preload
 * helper, which searches the whole page for a CSP nonce, so a Page with thousands of code blocks
 * paid for that search thousands of times. A failed load is forgotten, so the next block tries
 * again.
 */
export function loadColorize() {
  loading ??= import("./colorize").catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}
