// Keep this module free of imports, so browser clients never pull in code that touches files.

/** The lists a Trash can show. The Trash's switch shows them in this order. */
export const TRASH_SHOWS = ["all", "pages", "projects"] as const;

export type TrashShow = (typeof TRASH_SHOWS)[number];

export function isTrashShow(value: unknown): value is TrashShow {
  return TRASH_SHOWS.some((show) => show === value);
}

/** What the rule reads from a trash row: its kind and role, and a folder's count of each. */
export type TrashShowRow = {
  kind: string;
  role: string | null;
  pages: number;
  projects: number;
};

/**
 * Pages shows every Page, Projects included. A trashed folder shows as itself under a list when
 * the counts in its record say it holds items of that list.
 */
export function isShownInTrash(row: TrashShowRow, show: TrashShow): boolean {
  switch (show) {
    case "all":
      return true;
    case "pages":
      return row.kind === "page" || row.pages > 0;
    case "projects":
      return (row.kind === "page" && row.role === "project") || row.projects > 0;
  }
}

/** Each list's name in the Trash's switch, and in "Empty trash"'s question under it. */
export const TRASH_SHOW_LABELS: Record<TrashShow, string> = {
  all: "All",
  pages: "Pages",
  projects: "Projects",
};

/** What a Trash says when `show`'s list has nothing in the trash: a heading and a line under it. */
export function trashEmptyText(show: TrashShow): { title: string; body: string } {
  if (show === "all") {
    return { title: "Trash is empty", body: "Items you move to trash show up here." };
  }
  const label = TRASH_SHOW_LABELS[show];
  return {
    title: `No ${show === "pages" ? "pages" : label} in the trash`,
    body: `${label} you move to trash show up here.`,
  };
}

/** `items` is how many items `show`'s Trash lists: 1 or more. */
export function emptyTrashText(items: number, show: TrashShow): string {
  const where = show === "all" ? "in the trash" : `under “${TRASH_SHOW_LABELS[show]}” in the trash`;
  return items === 1
    ? `This will permanently delete the (1) item ${where}.`
    : `This will permanently delete all (${items}) items ${where}.`;
}
