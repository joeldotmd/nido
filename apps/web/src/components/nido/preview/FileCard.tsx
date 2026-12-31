import type { ItemSummary } from "@nido/core/content-contract";
import type { ReactNode } from "react";
import { rawUrl } from "@/api/raw-url";
import { Button } from "@nido/ui";
import { ItemIcon } from "../ItemIcon";
import { MessageLines } from "../MessageLines";
import { ItemIconSkeleton } from "../ItemIconSkeleton";
import { contentKind, formatItemDate, formatItemSize } from "../item-labels";
import type { KnownItem } from "../known-item";
import { BoxSkeleton, TextSkeleton } from "../TextSkeleton";
import { useWorkspace } from "../workspace-context";
import { useEntryFor } from "../trash/trashed-place";
import { readingOf } from "@/api/readings";
import { checkedDownload } from "../checked-download";

const cardClass =
  "bg-subtle rounded-viewer border-divider flex flex-col items-center gap-4 border px-6 py-12 text-center";

/** About as long as "147 bytes · Modified Jan 1, 2026". */
const DETAILS_LENGTH = 32;

/** Use known names and icons while reserving space for unavailable details. */
function FileCardPlaceholder({
  known,
}: {
  known: Pick<KnownItem, "name" | "nameLength" | "kind">;
}) {
  return (
    <div className={cardClass}>
      <ItemIconSkeleton kind={known.kind} name={known.name} size={48} />
      <div className="min-w-0 space-y-1">
        <p className="text-ui-base font-medium break-words">
          {known.name ?? <TextSkeleton length={known.nameLength} />}
        </p>
        <p className="text-ui-sm text-muted-foreground">
          <TextSkeleton length={DETAILS_LENGTH} />
        </p>
      </div>
      <BoxSkeleton className="rounded-control h-(--control-height) w-28" />
    </div>
  );
}

/**
 * A file Nido doesn't show: its details, an optional `message` with a `reason` under it, a line for each `\n`, `actions`,
 * then Download. `downloadPath` is the file saved, `item`'s own by default. A Page folder has no
 * size. While `item` is null, the card's shape shows from `known`.
 */
export function FileCard({
  item,
  known = { name: null, nameLength: 12, kind: null },
  downloadPath = item?.path,
  message,
  reason,
  actions,
}: {
  item: ItemSummary | null;
  known?: Pick<KnownItem, "name" | "nameLength" | "kind">;
  downloadPath?: string;
  message?: string;
  reason?: string;
  actions?: ReactNode;
}) {
  const { nest } = useWorkspace();
  const entryFor = useEntryFor();
  if (item === null || downloadPath === undefined) return <FileCardPlaceholder known={known} />;
  return (
    <div className={cardClass}>
      <ItemIcon kind={contentKind(item)} name={item.name} size={48} />
      <div className="min-w-0 space-y-1">
        <p className="text-ui-base font-medium break-words">{item.name}</p>
        <p className="text-ui-sm text-muted-foreground">
          {[
            item.size !== null && formatItemSize(item.size),
            `Modified ${formatItemDate(item.modifiedAt)}`,
            item.createdAt && `Created ${formatItemDate(item.createdAt)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {message ? (
        <div className="max-w-md space-y-1">
          <p className="text-ui-sm">{message}</p>
          {reason ? (
            <p className="text-ui-sm text-muted-foreground">
              <MessageLines message={reason} />
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-center gap-2">
        {actions}
        <Button variant="outline" asChild>
          <a
            href={rawUrl(nest.id, downloadPath, {
              download: true,
              entry: entryFor(downloadPath),
              seen: readingOf(item),
            })}
            download
            onClick={checkedDownload}
          >
            Download
          </a>
        </Button>
      </div>
    </div>
  );
}
