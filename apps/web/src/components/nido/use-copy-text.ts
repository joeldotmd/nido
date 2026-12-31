import { useEffect, useState } from "react";

/** What was last copied: its text, what to call it ("ID", "path"), and whether it worked. */
export type CopyResult = { text: string; what: string; copied: boolean };

/** How long "Copied" stays, so a second copy of the same value shows and is announced again. */
const COPIED_FOR_MS = 2000;

/** A failure stays until the next copy, since nothing else says what went wrong. */
export function useCopyText() {
  const [result, setResult] = useState<CopyResult | null>(null);
  useEffect(() => {
    if (!result?.copied) return;
    const timer = setTimeout(() => setResult(null), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [result]);

  function copy(what: string, text: string) {
    // The browser has no clipboard on an address that isn't secure.
    const written =
      "clipboard" in navigator
        ? navigator.clipboard.writeText(text)
        : Promise.reject(new Error("No clipboard"));
    void written.then(
      () => setResult({ text, what, copied: true }),
      () => setResult({ text, what, copied: false }),
    );
  }

  return { result, copy };
}

/** What a screen reader hears after a copy, such as "ID copied." */
export function copyAnnouncement(result: CopyResult | null): string {
  if (result === null) return "";
  const what = `${result.what.charAt(0).toUpperCase()}${result.what.slice(1)}`;
  return result.copied ? `${what} copied.` : `Copy failed. ${what}.`;
}
