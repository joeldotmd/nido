// `nido items` uses Core to filter, sort and group items for the selected Collection view.
// The CLI lists every group, including hidden board columns.

import { relative, resolve, sep } from "node:path";
import {
  anyOf,
  CollectionRunError,
  runCollectionView,
  type CollectionItem,
  type CollectionView,
  type HiddenRules,
  type ViewLayout,
} from "@nido/core";
import { resultsOutput } from "../ui/results-output.js";
import { danger, heading, path as pathStyle, secondary, warning } from "../ui/style.js";
import { relativeNestPath, requireNestRoot } from "./content-catalog.js";
import { contentView, warnOnStderr } from "./content-view.js";
import { readErrorReason } from "./content-read.js";
import { oneLine, shownValue } from "./fields.js";

export type ItemsCommandDeps = {
  /** Resolve the input path and display item paths relative to this folder. */
  cwd: string;
  /** Use this date for relative filters such as `today`. Defaults to the local date. */
  today?: string;
  /** Load the same hidden-file settings as `nido list`. If omitted, Core uses its defaults. */
  hidden?: (nestRoot: string) => Promise<HiddenRules>;
  print(line: string): void;
  printError(line: string): void;
};

export type ItemsCommandOptions = { view?: string };

export const LAYOUT_LABELS: Readonly<Record<ViewLayout, string>> = {
  list: "List",
  table: "Table",
  board: "Board",
  calendar: "Calendar",
  timeline: "Timeline",
  gallery: "Gallery",
};

const CURRENT_PATH = "(Current path)";

export const listedPath = (path: string) => (path === "." ? `. ${secondary(CURRENT_PATH)}` : path);

export const messagePath = (path: string) =>
  `\`${pathStyle(path)}\`${path === "." ? ` ${CURRENT_PATH}` : ""}`;

/** Print the title and path, then indent each visible field that has a value. */
function itemLines(
  item: CollectionItem,
  view: CollectionView,
  pathOf: (nestPath: string) => string,
  indent: string,
): string[] {
  const lines = [`${indent}${oneLine(item.title)}  ${listedPath(pathOf(item.path))}`];
  for (const name of view.show) {
    const field = item.fields.find((known) => known.name === name);
    const value = field ? shownValue(field.value) : null;
    if (value !== null) lines.push(`${indent}  ${oneLine(name)}: ${value}`);
  }
  return lines;
}

export async function runItemsCommand(
  inputPath: string,
  options: ItemsCommandOptions,
  deps: ItemsCommandDeps,
): Promise<boolean> {
  const unable = (reason: string) =>
    deps.printError(danger(`Unable to list the items of ${messagePath(inputPath)}: ${reason}`));
  try {
    const nestRoot = await requireNestRoot(deps.cwd);
    const path = relativeNestPath(nestRoot, inputPath, deps.cwd);
    const read = await runCollectionView(nestRoot, path, {
      ...(options.view !== undefined && { view: options.view }),
      ...(deps.today !== undefined && { today: deps.today }),
      ...(deps.hidden && { hidden: await deps.hidden(nestRoot) }),
    });
    const { view, run } = read;
    const pathOf = (nestPath: string) =>
      relative(deps.cwd, resolve(nestRoot, nestPath)).split(sep).join("/") || ".";

    const grouped = run.group === null ? "" : `, grouped by ${oneLine(run.group.field)}`;
    deps.print(
      `${heading("View:")} ${oneLine(view.name)} ${secondary(`(${LAYOUT_LABELS[view.layout]})`)}${grouped}`,
    );
    const others = read.views.filter((known) => known !== view).map((known) => oneLine(known.name));
    if (others.length > 0) deps.print(secondary(`Other views: ${others.join(", ")}`));
    deps.print("");

    if (run.items.length === 0 && run.group === null) {
      deps.print("No items.");
    } else if (run.group === null) {
      for (const item of run.items) {
        for (const line of itemLines(item, view, pathOf, "")) deps.print(line);
      }
    } else {
      const byPath = new Map(run.items.map((item) => [item.path, item]));
      const field = oneLine(run.group.field);
      for (const group of run.group.groups) {
        const name = group.value === null ? `No ${field}` : oneLine(group.value);
        deps.print(`${heading(name)} ${secondary(`(${group.paths.length})`)}`);
        for (const itemPath of group.paths) {
          const item = byPath.get(itemPath);
          if (item) for (const line of itemLines(item, view, pathOf, "  ")) deps.print(line);
        }
      }
    }
    if (run.needsGroupField) {
      deps.printError(warning("This board needs a status or single-choice field to group items."));
    }
    if (run.needsDateField) {
      const needs =
        view.layout === "timeline"
          ? "a date range field, or date fields named Start and Due,"
          : "a date field";
      deps.printError(warning(`This ${view.layout} needs ${needs} to place items.`));
    }
    for (const issue of [...read.issues, ...(read.collection?.issues ?? [])])
      deps.printError(warning(oneLine(issue.message)));
    for (const item of run.items) {
      for (const issue of item.issues) {
        deps.printError(warning(`${messagePath(pathOf(item.path))}: ${oneLine(issue.message)}`));
      }
    }
    return true;
  } catch (error) {
    if (error instanceof CollectionRunError) {
      if (error.code === "unknown-view") {
        const { known, problems } = await knownViews(deps.cwd, inputPath, options.view);
        const use = known.length > 0 ? ` Use ${anyOf(known)}.` : "";
        unable(`it has no view named "${oneLine(options.view ?? "")}".${use}`);
        for (const problem of problems) deps.printError(warning(problem));
      } else if (error.code === "not-a-page") {
        unable("it isn't a page with pages inside it.");
      } else {
        unable(`${error.message}`);
      }
      return false;
    }
    const reason = readErrorReason(error);
    unable(
      reason === null ? (error instanceof Error ? error.message : String(error)) : `${reason}.`,
    );
    return false;
  }
}

/** List the available views when the requested view doesn't exist, and why it can't be used. */
async function knownViews(cwd: string, inputPath: string, asked: string | undefined) {
  const nestRoot = await requireNestRoot(cwd);
  const read = await runCollectionView(nestRoot, relativeNestPath(nestRoot, inputPath, cwd));
  const ofView = (read.collection?.issues ?? []).filter(
    (issue) => issue.kind === "view" && issue.name === asked,
  );
  const problems = [...read.issues, ...ofView];
  return {
    known: read.views.map((view) => oneLine(view.name)),
    problems: problems.map((issue) => oneLine(issue.message)),
  };
}

export async function contentItems(path: string, options: ItemsCommandOptions): Promise<void> {
  const ok = await runItemsCommand(path, options, {
    cwd: process.cwd(),
    hidden: async (nestRoot) =>
      (await contentView(nestRoot, {}, process.env, warnOnStderr())).hidden,
    print: resultsOutput().print,
    printError: (line) => console.error(line),
  });
  if (!ok) process.exitCode = 1;
}
