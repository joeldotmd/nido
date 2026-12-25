import { dirname, join, resolve } from "node:path";
import type {
  AudioDetails,
  ContentTraversalSummary,
  ContentTreeNode,
  DiscoveryEntry,
  ItemSummary,
  ProjectList,
  ReferenceResolutionStatus,
  VideoCaptions,
} from "@nido/core";
import {
  getCliIcons,
  iconColumn,
  iconValue,
  resolveCliIconMode,
  type CliIconMode,
  type CliIcons,
} from "../ui/icons.js";
import {
  command,
  danger,
  heading,
  path as pathStyle,
  secondary,
  secondaryHeading,
  success,
  warning,
} from "../ui/style.js";

export type CliPlatform = NodeJS.Platform;

export function directoryTypeLabel(
  platform: CliPlatform = process.platform,
): "Folder" | "Directory" {
  return platform === "win32" ? "Folder" : "Directory";
}

export function discoveryEntryKindLabel(
  entry: DiscoveryEntry,
  platform: CliPlatform = process.platform,
): string {
  let label: string;
  if ("kind" in entry) {
    if (entry.kind === "container") label = directoryTypeLabel(platform);
    else if (entry.kind === "page") label = "Page";
    else if (entry.kind === "file") label = "File";
    else label = "Reference";
    if (entry.repository?.kind === "git") return `${label} · Git repo`;
    return label;
  }

  if (entry.entryKind === "symlink") return "Symlink";
  if (entry.entryKind === "invalid-reference") return "Invalid reference";
  return "Unsupported";
}

function discoveryEntryIcon(entry: DiscoveryEntry, icons: CliIcons): string {
  if ("kind" in entry) {
    if (entry.kind === "container") return icons.directory;
    if (entry.kind === "page") return icons.page;
    if (entry.kind === "file") return icons.file;
    return icons.reference;
  }

  if (entry.entryKind === "symlink") return icons.symlink;
  if (entry.entryKind === "invalid-reference") return icons.invalidReference;
  return icons.unsupported;
}

/**
 * Core returns paths relative to the command's `rootPath`. At a filesystem root (`/` or a drive
 * such as `C:\`), show the full path to restore the missing root prefix.
 */
export function cliPathFrom(rootPath: string | undefined, path: string): string {
  if (rootPath === undefined || path === ".") return path;
  const root = resolve(rootPath);
  return dirname(root) === root ? join(root, path) : path;
}

/** A path in a labeled field or a message, in the path style. `rootPath` as in `cliPathFrom`. */
export function formatCliPath(path: string, rootPath?: string): string {
  return path === "."
    ? `${pathStyle(".")} ${secondary("(Current path)")}`
    : pathStyle(cliPathFrom(rootPath, path));
}

export function formatTypeAnnotation(value: string): string {
  return secondary(`(${value})`);
}

function displayName(entry: DiscoveryEntry, root = false): string {
  if (root && entry.path === ".") return `. ${secondary("(Current path)")}`;
  return entry.name;
}

export function characterWidth(value: string): number {
  return Array.from(value).length;
}

export function padName(value: string, width: number): string {
  return value + " ".repeat(Math.max(0, width - characterWidth(value)));
}

/** What a listing calls an item: a Nido Page's title, or the name of anything else. */
export function itemLabel(item: Pick<ItemSummary, "name" | "title">): string {
  return item.title ?? item.name;
}

export function formatDiscoveryEntryInline(
  entry: DiscoveryEntry,
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
): string {
  const icons = getCliIcons(iconMode);
  return `${iconValue(discoveryEntryIcon(entry, icons), entry.name)} ${formatTypeAnnotation(
    discoveryEntryKindLabel(entry, platform),
  )}`;
}

/** The type text, with `Ignored` for a Git-ignored item. */
function hiddenAwareType(entry: DiscoveryEntry, platform: CliPlatform, ignored: boolean): string {
  return formatTypeAnnotation(
    `${discoveryEntryKindLabel(entry, platform)}${ignored ? " · Ignored" : ""}`,
  );
}

/** Git-ignored rows and rows the peek reveals are dimmed. */
export function dimmedIfHidden(row: string, hidden: ItemSummary["hidden"] | undefined): string {
  return hidden?.gitIgnored || hidden?.revealedBy ? secondary(row) : row;
}

/** `hidden` holds each entry's hidden state, in the same order as `entries`. */
export function formatDiscoveryEntryList(
  entries: DiscoveryEntry[],
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
  hidden: ItemSummary["hidden"][] = [],
): string[] {
  const icons = getCliIcons(iconMode);
  const nameWidth = entries.reduce(
    (width, entry) => Math.max(width, characterWidth(entry.name)),
    0,
  );

  return entries.map((entry, index) =>
    dimmedIfHidden(
      `${iconColumn(discoveryEntryIcon(entry, icons))}${padName(entry.name, nameWidth)}  ${hiddenAwareType(
        entry,
        platform,
        hidden[index]?.gitIgnored ?? false,
      )}`,
      hidden[index],
    ),
  );
}

/**
 * Projects by title, then by Nest path, since they come from across the Nest. The hidden group,
 * under a dimmed heading, only with `showHidden`. One title and one path column across both groups.
 */
export function formatProjectList(
  projects: ProjectList,
  iconMode: CliIconMode = "auto",
  showHidden = false,
): string[] {
  const icon = iconColumn(getCliIcons(iconMode).project);
  const hidden = showHidden ? projects.hidden : [];
  const listed = [...projects.items, ...hidden];
  const width = (value: (project: ItemSummary) => string) =>
    listed.reduce((widest, project) => Math.max(widest, characterWidth(value(project))), 0);
  const labelWidth = width(itemLabel);
  const pathWidth = width((project) => project.path);
  const row = (project: ItemSummary) =>
    `${icon}${padName(itemLabel(project), labelWidth)}  ${padName(project.path, pathWidth)}  ${formatTypeAnnotation(
      `Project${project.hidden.gitIgnored ? " · Ignored" : ""}`,
    )}`;

  const lines = projects.items.map((project) => dimmedIfHidden(row(project), project.hidden));
  if (hidden.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(secondaryHeading(`Hidden projects (${hidden.length})`));
    lines.push(...hidden.map((project) => secondary(row(project))));
  }
  return lines;
}

function resolutionDisplay(status: ReferenceResolutionStatus, icons: CliIcons): string {
  if (status === "resolved") return success(iconValue(icons.success, "Resolved"));
  if (status === "unresolved") return warning(iconValue(icons.warning, "Unresolved"));
  return secondary(iconValue(icons.unchecked, "Unchecked"));
}

function formatProperties(properties: Array<[label: string, value: string]>): string[] {
  const labelWidth = properties.reduce((width, [label]) => Math.max(width, label.length), 0);
  return properties.map(
    ([label, value]) =>
      `${secondary(`${label}:`)}${" ".repeat(labelWidth - label.length + 1)}${value}`,
  );
}

/** What `nido inspect` adds for a media file: an audio file's details, a video's captions file. */
export type MediaDetails = { audio?: AudioDetails; captions?: VideoCaptions };

/** A duration as `m:ss`, or `h:mm:ss` from an hour, rounded to the second. */
export function formatDuration(seconds: number): string {
  const total = Math.round(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const [hours, minutes] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60)];
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(total % 60)}`
    : `${minutes}:${pad(total % 60)}`;
}

function mediaProperties(media: MediaDetails, rootPath?: string): Array<[string, string]> {
  const none = secondary("None");
  const properties: Array<[string, string]> = [];
  if (media.audio) {
    const { title, artist, album, durationSeconds, cover } = media.audio;
    properties.push(
      ["Title", title ?? none],
      ["Artist", artist ?? none],
      ["Album", album ?? none],
      [
        "Duration",
        durationSeconds === null ? secondary("Unknown") : formatDuration(durationSeconds),
      ],
      ["Cover", cover ? `${cover.mediaType}, ${cover.size.toLocaleString("en-US")} bytes` : none],
    );
  }
  if (media.captions) {
    const { path } = media.captions;
    properties.push(["Captions", path === null ? none : formatCliPath(path, rootPath)]);
  }
  return properties;
}

/**
 * `rootPath` is the folder `entry`'s paths are relative to, as in `cliPathFrom`. `media` adds an
 * audio file's details or a video's captions file. `title`, a Nido Page's title, heads the details
 * in place of the name.
 */
export function formatDiscoveryEntryDetails(
  entry: DiscoveryEntry,
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
  rootPath?: string,
  media: MediaDetails = {},
  title: string | null = null,
): string[] {
  const icons = getCliIcons(iconMode);
  const properties: Array<[string, string]> = [
    ["Type", iconValue(discoveryEntryIcon(entry, icons), discoveryEntryKindLabel(entry, platform))],
    ["Path", formatCliPath(entry.path, rootPath)],
  ];

  if (entry.parentPath !== null) {
    properties.push([
      "Parent",
      iconValue(icons.directory, formatCliPath(entry.parentPath, rootPath)),
    ]);
  }

  if ("kind" in entry && entry.kind === "page") {
    properties.push(["Representation", secondary(entry.representation)]);
    properties.push(["Page path", iconValue(icons.page, formatCliPath(entry.pagePath, rootPath))]);
  }

  if ("kind" in entry && entry.kind === "reference") {
    properties.push(["Reference schema", secondary(entry.referenceSchema)]);
    properties.push(["Target ID", secondary(entry.target.id)]);
    if (entry.target.path) {
      properties.push([
        "Target path",
        iconValue(icons.directory, formatCliPath(entry.target.path)),
      ]);
    }
    if (entry.label) properties.push(["Label", entry.label]);
    properties.push(["Resolution", resolutionDisplay(entry.resolution, icons)]);
  }

  if ("entryKind" in entry && entry.entryKind === "invalid-reference") {
    properties.push(["Error", danger(iconValue(icons.warning, entry.error))]);
  }

  properties.push(...mediaProperties(media, rootPath));

  if (entry.system) {
    properties.push(["System", iconValue(icons.system, "Yes")]);
  }

  return [
    iconValue(discoveryEntryIcon(entry, icons), heading(title ?? entry.name)),
    "",
    ...formatProperties(properties),
  ];
}

export function formatContentTree(
  node: ContentTreeNode,
  depth = 0,
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
): string[] {
  const lines = [
    formatContentTreeEntry(node.entry, depth, Boolean(node.ignored), platform, iconMode),
  ];
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index]!;
    lines.push(
      ...formatContentTreeWithGuides(
        child,
        depth + 1,
        platform,
        iconMode,
        [],
        index === node.children.length - 1,
      ),
    );
  }
  return lines;
}

function formatContentTreeWithGuides(
  node: ContentTreeNode,
  depth: number,
  platform: CliPlatform,
  iconMode: CliIconMode,
  ancestorHasNextSibling: boolean[],
  isLastSibling: boolean,
): string[] {
  const lines = [
    formatContentTreeEntry(node.entry, depth, Boolean(node.ignored), platform, iconMode, {
      ancestorHasNextSibling,
      isLastSibling,
    }),
  ];
  const childAncestors =
    depth === 0 ? ancestorHasNextSibling : [...ancestorHasNextSibling, !isLastSibling];
  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index]!;
    lines.push(
      ...formatContentTreeWithGuides(
        child,
        depth + 1,
        platform,
        iconMode,
        childAncestors,
        index === node.children.length - 1,
      ),
    );
  }
  return lines;
}

export type ContentTreeGuideContext = {
  ancestorHasNextSibling: readonly boolean[];
  isLastSibling: boolean;
};

function treeGuidePrefix(
  depth: number,
  iconMode: CliIconMode,
  guide?: ContentTreeGuideContext,
): string {
  if (depth === 0) return "";
  if (!guide) return "  ".repeat(depth);

  const unicode = resolveCliIconMode(iconMode) === "unicode";
  const vertical = unicode ? "\u2502   " : "|   ";
  const blank = "    ";
  const branch = guide.isLastSibling
    ? unicode
      ? "\u2514\u2500\u2500 "
      : "`-- "
    : unicode
      ? "\u251C\u2500\u2500 "
      : "|-- ";
  return secondary(
    guide.ancestorHasNextSibling.map((hasNext) => (hasNext ? vertical : blank)).join("") + branch,
  );
}

export function formatContentTreeEntry(
  entry: DiscoveryEntry,
  depth: number,
  ignored = false,
  platform: CliPlatform = process.platform,
  iconMode: CliIconMode = "auto",
  guide?: ContentTreeGuideContext,
  revealedBy: ItemSummary["hidden"]["revealedBy"] = null,
): string {
  const icons = getCliIcons(iconMode);
  const name = displayName(entry, depth === 0);
  const row = `${iconColumn(discoveryEntryIcon(entry, icons))}${name} ${hiddenAwareType(entry, platform, ignored)}`;
  return `${treeGuidePrefix(depth, iconMode, guide)}${dimmedIfHidden(row, { gitIgnored: ignored, revealedBy })}`;
}

export function formatContentTraversalSummary(
  summary: ContentTraversalSummary,
  iconMode: CliIconMode = "auto",
): string[] {
  const icons = getCliIcons(iconMode);
  const lines: string[] = [];

  if (summary.hiddenIgnoredEntries > 0) {
    lines.push(
      secondary(
        `${summary.hiddenIgnoredEntries} ignored ${summary.hiddenIgnoredEntries === 1 ? "entry" : "entries"} hidden by Git rules.`,
      ),
    );
  }
  if (summary.shownIgnoredEntries > 0) {
    lines.push(
      secondary(
        `${summary.shownIgnoredEntries} ignored ${summary.shownIgnoredEntries === 1 ? "entry" : "entries"} shown as ${summary.shownIgnoredEntries === 1 ? "a leaf" : "leaves"}.`,
      ),
    );
  }
  if (summary.hiddenRepositoryInternals > 0) {
    lines.push(
      `${secondary(
        `${summary.hiddenRepositoryInternals} repository-internal ${summary.hiddenRepositoryInternals === 1 ? "entry" : "entries"} hidden. Use`,
      )} ${command("--internal")} ${secondary(
        `to include ${summary.hiddenRepositoryInternals === 1 ? "it" : "them"}.`,
      )}`,
    );
  }
  if (summary.prunedRepositories > 0) {
    lines.push(
      secondary(
        `${summary.prunedRepositories} Git ${summary.prunedRepositories === 1 ? "repository" : "repositories"} shown as ${summary.prunedRepositories === 1 ? "a root" : "roots"} only. Target a repo directly to expand it.`,
      ),
    );
  }
  if (summary.truncatedByDepth) {
    lines.push(
      `${warning(iconValue(icons.warning, `Tree stopped at depth ${summary.maxDepth}.`))} ${secondary("Use")} ${command("--depth <n>")} ${secondary("or")} ${command("--all")} ${secondary("to expand.")}`,
    );
  }
  if (summary.truncatedByEntries) {
    lines.push(
      `${warning(iconValue(icons.warning, `Tree stopped after ${summary.maxEntries} entries.`))} ${secondary("Use")} ${command("--max-entries <n>")} ${secondary("or")} ${command("--all")} ${secondary("to expand.")}`,
    );
  }

  return lines;
}
