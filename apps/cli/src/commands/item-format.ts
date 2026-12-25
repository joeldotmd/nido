import type { ItemSummary, NameSearchResult, PageGroup } from "@nido/core";
import {
  characterWidth,
  dimmedIfHidden,
  directoryTypeLabel,
  formatTypeAnnotation,
  itemLabel,
  padName,
  type CliPlatform,
} from "./content-format.js";
import {
  getCliIcons,
  iconColumn,
  iconColumnWidth,
  type CliIconMode,
  type CliIcons,
} from "../ui/icons.js";
import { heading, path, secondary } from "../ui/style.js";

/** The type text of a catalog item, as `list` names the same kinds. */
function itemTypeLabel(item: ItemSummary, platform: CliPlatform): string {
  let label: string;
  if (item.kind === "page") label = item.role === "project" ? "Project" : "Page";
  else if (item.kind === "container") label = directoryTypeLabel(platform);
  else if (item.kind === "file") label = "File";
  else if (item.kind === "reference") label = "Reference";
  else if (item.kind === "symlink") label = "Symlink";
  else if (item.kind === "invalid-reference") label = "Invalid reference";
  else label = "Unsupported";
  if (item.repository?.kind === "git") label += " · Git repo";
  return item.hidden.gitIgnored ? `${label} · Ignored` : label;
}

function itemIcon(item: ItemSummary, icons: CliIcons): string {
  if (item.kind === "page") return item.role === "project" ? icons.project : icons.page;
  if (item.kind === "container") return icons.directory;
  if (item.kind === "file") return icons.file;
  if (item.kind === "reference") return icons.reference;
  if (item.kind === "symlink") return icons.symlink;
  if (item.kind === "invalid-reference") return icons.invalidReference;
  return icons.unsupported;
}

function widest(values: string[]): number {
  return values.reduce((width, value) => Math.max(width, characterWidth(value)), 0);
}

/** How wide a listing's labels, paths and icons are, so every row lines up (`columnWidths`). */
type ColumnWidths = { label: number; path: number; icon: number };

/** The widths that line up `items`' labels, paths and icons, also across groups. */
function columnWidths(items: ItemSummary[], icons: CliIcons): ColumnWidths {
  return {
    label: widest(items.map(itemLabel)),
    path: widest(items.map((item) => item.path)),
    icon: iconColumnWidth(items.map((item) => itemIcon(item, icons))),
  };
}

/**
 * Show each item's title or fallback name, Nest path and type so items from different folders are
 * distinguishable. Dim hidden and Git-ignored rows. Pad labels, paths and icons to `widths` so
 * wide ASCII icons such as `[PJ]` don't shift the columns.
 */
function itemRows(
  items: ItemSummary[],
  widths: ColumnWidths,
  icons: CliIcons,
  platform: CliPlatform,
): string[] {
  return items.map((item) =>
    dimmedIfHidden(
      `${iconColumn(itemIcon(item, icons), widths.icon)}${padName(itemLabel(item), widths.label)}  ${padName(item.path, widths.path)}  ${formatTypeAnnotation(
        itemTypeLabel(item, platform),
      )}`,
      item.hidden,
    ),
  );
}

/**
 * The Pages view: each folder's path, in the path style, as a heading over its Pages, in tree
 * order. The Nest top's group is headed by the Nest's name, in bold.
 */
export function formatPageGroups(
  groups: PageGroup[],
  iconMode: CliIconMode = "auto",
  platform: CliPlatform = process.platform,
): string[] {
  if (groups.length === 0) return ["No Pages yet."];
  const icons = getCliIcons(iconMode);
  const widths = columnWidths(
    groups.flatMap((group) => group.pages),
    icons,
  );
  return groups.flatMap((group, index) => [
    ...(index > 0 ? [""] : []),
    group.groupPath === "." ? heading(group.groupName) : path(group.groupName),
    ...itemRows(group.pages, widths, icons, platform),
  ]);
}

/** Name search results, best matches first, with a note when there were more. */
export function formatNameSearch(
  result: NameSearchResult,
  iconMode: CliIconMode = "auto",
  platform: CliPlatform = process.platform,
): string[] {
  if (result.items.length === 0) return ["No matches."];
  const icons = getCliIcons(iconMode);
  const lines = itemRows(result.items, columnWidths(result.items, icons), icons, platform);
  if (result.truncated)
    lines.push("", secondary(`Showing the first ${result.items.length} matches`));
  return lines;
}
