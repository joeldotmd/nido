import { useState } from "react";
import { UiIcon } from "@nido/ui";
import type { IconRoleId } from "@nido/core/icon-roles";
import { cn } from "@/lib/utils";
import type { SaveStatus } from "./save-queue";

const saveStatusConfig = {
  saved: { label: "Saved", icon: "ui.save.saved" },
  saving: { label: "Saving", icon: "ui.save.saving" },
  "not-saved": { label: "Not saved", icon: "ui.save.not-saved" },
} satisfies Record<SaveStatus, { label: string; icon: IconRoleId }>;

type Announcement = {
  /** The status this was worked out for. */
  status: SaveStatus;
  /** What screen readers announce now; null when nothing is. */
  text: string | null;
  /** Whether "Not saved" is waiting for the "Saved" that ends it. */
  failed: boolean;
};

/**
 * Announces only "Not saved" and the "Saved" that ends it: Saving and an ordinary Saved come with
 * every pause in typing. Any other status change clears the announcement, so it never says what
 * the bar doesn't.
 */
function announce(last: Announcement, status: SaveStatus): Announcement {
  if (status === "not-saved") return { status, text: "Not saved", failed: true };
  if (status === "saved" && last.failed) return { status, text: "Saved", failed: false };
  return { status, text: null, failed: last.failed };
}

/**
 * Shows the icon alone where its bar is under 512px wide. The word stays for screen readers, which
 * hear only "Not saved" and the "Saved" that ends it (`announce`). The icons stay still.
 */
export function SaveStatusIndicator({ status }: { status: SaveStatus }) {
  const { label, icon } = saveStatusConfig[status];
  const [announcement, setAnnouncement] = useState<Announcement>({
    status,
    text: null,
    failed: status === "not-saved",
  });
  if (announcement.status !== status) setAnnouncement(announce(announcement, status));

  return (
    <span
      className={cn(
        "text-ui-sm flex min-h-8 items-center gap-1.5 font-medium whitespace-nowrap",
        status === "not-saved" ? "text-destructive-text" : "text-muted-foreground",
      )}
    >
      <UiIcon icon={icon} size="text" />
      {/* While announced, the word is read once, from the announcement. */}
      <span
        className="@max-[512px]/bar:sr-only"
        aria-hidden={announcement.text !== null || undefined}
      >
        {label}
      </span>
      <span role="status" className="sr-only">
        {announcement.text}
      </span>
    </span>
  );
}
