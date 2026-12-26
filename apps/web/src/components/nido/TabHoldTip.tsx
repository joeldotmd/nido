import { Button } from "@nido/ui";
import { useState } from "react";
import { readStored, writeStored } from "@/lib/browser-storage";

const STORAGE_KEY = "nido.tips.tabHold";
const isTrue = (value: unknown): value is true => value === true;

/**
 * On a phone, where a tab's menu only opens with a press and hold, a tip that says so, under the
 * tab row and the page's own row: it shows the first time two tabs are open (`shown`), until
 * "Got it", which this browser then remembers.
 */
export function TabHoldTip({ shown }: { shown: boolean }) {
  const [done, setDone] = useState(() => readStored(STORAGE_KEY, isTrue) ?? false);
  if (!shown || done) return null;
  return (
    <div
      role="note"
      aria-label="Tip"
      className="bg-popover text-popover-foreground border-divider rounded-surface shadow-nido-floating absolute top-22 right-2 left-2 z-20 flex items-center gap-3 border py-3 pr-2 pl-4"
    >
      <p className="text-ui-base flex-1">
        Press and hold a tab for more options, such as Close other tabs.
      </p>
      <Button
        variant="ghost"
        onClick={() => {
          writeStored(STORAGE_KEY, true);
          setDone(true);
        }}
      >
        Got it
      </Button>
    </div>
  );
}
