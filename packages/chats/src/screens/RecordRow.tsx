import { memo } from "react";
import { UiIcon } from "@nido/ui";
import type { TimelineItem } from "../contract";

type RecordItem = Extract<TimelineItem, { kind: "record" }>;

/** Permission decisions appear before the request title. */
const labels = { "allow-once": "Allowed once:", deny: "Denied:" } as const;
const icons = { "allow-once": "ui.chats.allowed", deny: "ui.chats.denied" } as const;

/**
 * Shows the permission decision and request title. If the decision ended the reply,
 * `stopped` explains why.
 */
export const RecordRow = memo(function RecordRow({
  record,
  stopped,
}: {
  record: RecordItem;
  stopped?: string;
}) {
  return (
    <p
      className={`text-ui-sm text-muted-foreground flex min-h-(--chat-row-height) min-w-0 items-center gap-2 max-sm:min-h-(--control-height) ${stopped ? "max-sm:flex-wrap max-sm:gap-y-0.5 max-sm:py-1" : ""}`}
    >
      <UiIcon icon={icons[record.answer]} size={16} />
      <span className="text-foreground font-medium whitespace-nowrap">{labels[record.answer]}</span>
      <span className="min-w-0 truncate font-mono text-[12.5px] max-sm:flex-1 max-sm:basis-0">
        {record.title}
      </span>
      {/* On phones, put the explanation on a separate line to leave room for the title. */}
      {stopped ? (
        <span className="shrink-0 whitespace-nowrap max-sm:basis-full max-sm:pl-6">
          <span className="max-sm:hidden">· </span>
          {stopped}
        </span>
      ) : null}
    </p>
  );
});
