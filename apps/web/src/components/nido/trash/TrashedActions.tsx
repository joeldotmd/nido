import type { ItemSummary } from "@nido/core/content-contract";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  UiIcon,
} from "@nido/ui";
import { rawUrl } from "@/api/raw-url";
import { copyLinkHandler, ITEM_ACTIONS } from "../item-actions";
import { sourcePath } from "../item-labels";
import { useItemPublicLink } from "../open-item";
import { PanelMaximizeButton } from "../panel-maximize";
import { useWorkspace } from "../workspace-context";
import { useEntryFor } from "./trashed-place";

/**
 * A trashed item's Page bar: its panel's Maximize, then More actions with only what reads it. Copy
 * link, the item's own permanent link, when it has an ID; Download, a file or a Page's file from
 * the trash (a folder has none); and View details. While the item loads (`item` null), More
 * actions shows but can't be used yet.
 */
export function TrashedActions({
  item,
  onShowDetails,
}: {
  item: ItemSummary | null;
  onShowDetails(): void;
}) {
  const { nest } = useWorkspace();
  const publicLink = useItemPublicLink();
  const entryFor = useEntryFor();
  // A file's bytes, or a Page's file, from the trash. A folder has no zip from the trash.
  const file = item && (item.kind === "page" ? sourcePath(item) : item.size !== null && item.path);
  const download = file
    ? rawUrl(nest.id, file, { download: true, entry: entryFor(file) })
    : undefined;
  const id = item?.id ?? null;
  const copyLink = copyLinkHandler(item && id !== null ? () => publicLink(item) : undefined);
  const row = (action: keyof typeof ITEM_ACTIONS) => (
    <>
      <UiIcon icon={ITEM_ACTIONS[action].icon} />
      {ITEM_ACTIONS[action].label}
    </>
  );
  return (
    <div className="flex items-center gap-(--bar-gap)">
      <PanelMaximizeButton />
      {/* A modal menu would leave the page unclickable once the details it opens are closed. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="More actions" inert={item === null}>
            <UiIcon icon="ui.action.more" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {copyLink ? (
            <DropdownMenuItem onSelect={copyLink}>{row("copy-link")}</DropdownMenuItem>
          ) : null}
          {download === undefined ? null : (
            <DropdownMenuItem asChild>
              <a href={download} download>
                {row("download")}
              </a>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onShowDetails}>{row("details")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
