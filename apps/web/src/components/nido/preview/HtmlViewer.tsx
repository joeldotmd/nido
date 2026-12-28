import type { ItemSummary } from "@nido/core/content-contract";
import { htmlScriptsInEffect } from "@nido/core/setting-choices";
import { useState, type SyntheticEvent } from "react";
import { sealedHtmlUrl } from "@/api/raw-url";
import { useSettings } from "@/settings/settings-context";
import { useWorkspace } from "../workspace-context";
import { sealedPageHolder } from "./sealed-page";
import { SealedPageNotice } from "./SealedPageNotice";
import { useEntryFor } from "../trash/trashed-place";
import { useAddressSeen } from "../use-address-seen";

/** The least time between two returns, so a file that navigates as soon as it loads can't spin. */
const RETURN_GAP_MS = 1000;

/**
 * Puts the file's frame back on its file each time it navigates. The holder's `frame-src` already
 * stops anything else loading, but Chromium then shows its own "blocked" page in the frame. A file
 * that navigates as soon as it loads would loop, so a return within `RETURN_GAP_MS` of the last one
 * waits out the rest of that time.
 */
function returnOnNavigation(event: SyntheticEvent<HTMLIFrameElement>) {
  // The holder is a `srcdoc` page, so it shares the Web app's origin; the file's frame never does.
  const frame = event.currentTarget.contentDocument?.querySelector("iframe");
  if (!frame) return;
  const home = frame.src;
  let returning = false;
  let returnedAt = 0;
  // The holder's load waits for the file's first one, so every load from here on is a navigation.
  frame.addEventListener("load", () => {
    if (returning) {
      returning = false;
      returnedAt = Date.now();
      return;
    }
    returning = true;
    const wait = Math.max(0, returnedAt + RETURN_GAP_MS - Date.now());
    setTimeout(() => {
      frame.src = home;
    }, wait);
  });
}

/**
 * The API serves the file with an opaque origin and no requests out, and a holder page keeps its
 * frame from loading anything else (`sealed-page.ts`). `onLoad` runs once the file has loaded,
 * because the holder's load waits for the file's first one. When the file tries to leave, the
 * holder's policy reports it in Chromium, Firefox and WebKit alike, and a notice says why it
 * stayed.
 */
export function HtmlViewer({ item, onLoad }: { item: ItemSummary; onLoad?(): void }) {
  const { nest } = useWorkspace();
  const entryFor = useEntryFor();
  const seen = useAddressSeen(item);
  const { snapshot } = useSettings();
  // The version of the file that tried to leave, so another file or a change starts without it.
  const [leftFrom, setLeftFrom] = useState<string | null>(null);
  // Without settings, scripts are blocked. The API reads the setting itself, and the frame's
  // `sandbox` and the file's policy both apply, so the stricter one wins.
  const runScripts = snapshot !== null && htmlScriptsInEffect(snapshot) === "run";
  const page = new URL(
    sealedHtmlUrl(nest.id, item.path, { entry: entryFor(item.path), seen }),
    window.location.href,
  );
  const holder = sealedPageHolder(page, { title: item.name, runScripts });
  // Another file, this one changed on disk, or a change to `preview.htmlScripts` loads afresh.
  const version = `${page.href}|${item.modifiedAt}|${item.size ?? ""}|${runScripts}`;
  const watch = (event: SyntheticEvent<HTMLIFrameElement>) => {
    onLoad?.();
    returnOnNavigation(event);
    event.currentTarget.contentWindow?.addEventListener("securitypolicyviolation", (violation) => {
      if (violation.effectiveDirective === "frame-src") setLeftFrom(version);
    });
  };
  return (
    <div className="absolute inset-0">
      <iframe
        key={version}
        srcDoc={holder}
        title={item.name}
        onLoad={watch}
        className="block h-full w-full border-0"
      />
      <SealedPageNotice
        shown={leftFrom === version}
        page={page}
        onDismiss={() => setLeftFrom(null)}
      />
    </div>
  );
}
