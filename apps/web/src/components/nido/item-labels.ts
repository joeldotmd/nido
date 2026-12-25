import type { ItemSummary } from "@nido/core/content-contract";
import { parentPath } from "@/lib/nest-path";
import type { NidoContentKind } from "./workspace-types";

/** The icon an item shows: Project Pages and Git repositories have their own. */
export function contentKind(item: ItemSummary): NidoContentKind {
  switch (item.kind) {
    case "page":
      return item.role === "project" ? "project" : "page";
    case "container":
      return item.repository ? "repository" : "container";
    case "reference":
    case "invalid-reference":
      return "reference";
    default:
      return "file";
  }
}

const fileTypes: [RegExp, string][] = [
  [/\.pdf$/, "PDF"],
  [/\.docx?$/, "Word document"],
  [/\.xlsx?$/, "Excel workbook"],
  [/\.csv$/, "CSV"],
  [/\.(png|jpe?g|gif|webp|svg)$/, "Image"],
  [/\.(zip|7z|tar|gz)$/, "Archive"],
  [/\.tsx?$/, "TypeScript"],
  [/\.jsx?$/, "JavaScript"],
  [/\.css$/, "CSS"],
  [/\.html$/, "HTML"],
  [/\.json$/, "JSON"],
  [/\.py$/, "Python"],
  [/\.sql$/, "SQL"],
  [/\.sh$/, "Shell script"],
  [/\.mdx?$/, "Markdown"],
  [/dockerfile/, "Dockerfile"],
  [/\.ya?ml$/, "YAML"],
  [/^\.env$/, "Environment file"],
  [/^\.gitignore$/, "Git ignore"],
];

/**
 * A Nido Page's title, else the name. Tabs, last crumbs and the lists of Pages and Projects show
 * it; the Explorer and a folder's contents show the name.
 */
export const itemTitle = (item: Pick<ItemSummary, "name" | "title">): string =>
  item.title ?? item.name;

/** What an item is, in words: "Folder", "Nido Page", or the file's type from its name. */
export function itemTypeLabel(item: ItemSummary): string {
  switch (contentKind(item)) {
    case "container":
      return "Folder";
    case "repository":
      return "Repository";
    case "page":
      return "Nido Page";
    case "project":
      return "Nido Project";
    case "reference":
      return "Reference";
    default: {
      const lower = item.name.toLowerCase();
      return fileTypes.find(([pattern]) => pattern.test(lower))?.[1] ?? "File";
    }
  }
}

const isSameDay = (left: Date, right: Date) => left.toDateString() === right.toDateString();

/** "Today, 9:41", "Yesterday, 18:02", or the date. */
export function formatItemDate(value: string): string {
  const date = new Date(value);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    date,
  );
  if (isSameDay(date, now)) return `Today, ${time}`;
  if (isSameDay(date, yesterday)) return `Yesterday, ${time}`;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

const byteUnits = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** "512 bytes", "4.2 kB": decimal units, as file managers show them. Folders have no size. */
export function formatItemSize(size: number | null): string {
  if (size === null) return "—";
  let exponent = size > 0 ? Math.min(Math.floor(Math.log10(size) / 3), byteUnits.length - 1) : 0;
  // 999,999 bytes rounds to 1,000 kB, which reads better as 1 MB.
  if (exponent > 0 && exponent < byteUnits.length - 1 && size / 1000 ** exponent >= 999.95) {
    exponent += 1;
  }
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: byteUnits[exponent],
    unitDisplay: exponent === 0 ? "long" : "short",
    maximumFractionDigits: exponent === 0 ? 0 : 1,
  }).format(size / 1000 ** exponent);
}

/**
 * Which of the entries Nido manages itself an item is, for its tooltip. A worktree's `.git` is a
 * file, and the tooltip says so.
 */
function implementationReason(item: ItemSummary): string {
  const segments = item.path.split("/");
  const own = segments.at(-1);
  if (own === ".nido") return "Hidden: Nido's own folder";
  if (own === ".git")
    return item.kind === "container" ? "Hidden: Git's own folder" : "Hidden: Git's own file";
  if (segments.includes(".nido")) return "Hidden: in Nido's own folder";
  if (segments.includes(".git")) return "Hidden: in Git's own folder";
  return "Nido's Page file";
}

/** Why a hidden item is hidden, for its tooltip; null for an item that isn't. */
export function hiddenReason(item: ItemSummary): string | null {
  if (item.hidden.gitIgnored || item.hidden.revealedBy === "git-ignore") return "Git-ignored";
  switch (item.hidden.revealedBy) {
    case "dotfile":
      return "Hidden: name starts with a dot";
    case "pattern":
      return "Hidden by files.hide";
    case "implementation":
      return implementationReason(item);
    default:
      return null;
  }
}

/** The folder an item is in, for people: "resources / samples", or the Nest's name at its top. */
export function itemLocation(path: string, nestName: string): string {
  const folder = parentPath(path);
  return folder === "." ? nestName : folder.split("/").join(" / ");
}

/** Every folder above an item, outermost first, without the Nest top. */
export function ancestorPaths(path: string): string[] {
  const parts = path === "." ? [] : path.split("/").slice(0, -1);
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/** The file whose text Source shows: a Page folder's is its `page.md`, as Core names it. */
export function sourcePath(item: Pick<ItemSummary, "path" | "pageRepresentation">) {
  if (item.pageRepresentation !== "page-container") return item.path;
  return item.path === "." ? "page.md" : `${item.path}/page.md`;
}
