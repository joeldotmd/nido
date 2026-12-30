import { findBrokenLinks, type BrokenLink, type BrokenLinkReason } from "@nido/core";
import { plural, SKIPPED_LINK_FILE_REASONS } from "@nido/core/move-review";
import { requireNestRoot } from "./content-catalog.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger, path, secondary, success, warning } from "../ui/style.js";

type BrokenLinksDeps = {
  nestRootPath: string;
  print(line: string): void;
  printError(line: string): void;
  find?: typeof findBrokenLinks;
};

/** Why a link reaches nothing, in the Web app's words for a broken link. */
const BROKEN_REASONS: Record<BrokenLinkReason, string> = {
  "not-found": "no item at this link",
  "outside-nest": "this link points outside the Nest",
  ambiguous: "more than one item matches this link",
  "unsafe-scheme": "links that run code are not allowed due to security reasons",
  "office-app": "links that open Office apps are not allowed due to browser security reasons",
  "local-file": "the browser blocks links to files on this computer",
};

function byFile(links: BrokenLink[]): Map<string, BrokenLink[]> {
  const files = new Map<string, BrokenLink[]>();
  for (const link of links) files.set(link.path, [...(files.get(link.path) ?? []), link]);
  return files;
}

/**
 * `nido links --broken`: every link in the Nest's Markdown that reaches nothing, grouped by file,
 * with a total at the top and again at the end. Read-only. False when the Nest couldn't be read.
 */
export async function runBrokenLinksCommand(deps: BrokenLinksDeps): Promise<boolean> {
  let report;
  try {
    report = await (deps.find ?? findBrokenLinks)(deps.nestRootPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.printError(danger(`Unable to check the Nest's links: ${message}`));
    return false;
  }

  const files = byFile(report.links);
  const total =
    report.links.length === 0
      ? success("No broken links.")
      : warning(
          `Broken links: ${plural(report.links.length, "broken link")} in ${plural(files.size, "file")}`,
        );
  deps.print(total);
  for (const [file, links] of files) {
    deps.print("");
    deps.print(path(file));
    const width = Math.max(...links.map((link) => String(link.line).length));
    for (const link of links) {
      deps.print(
        `  ${secondary(String(link.line).padStart(width))}  ${link.link}  ${secondary(BROKEN_REASONS[link.reason])}`,
      );
    }
  }

  if (report.unchecked.length > 0) {
    deps.print("");
    deps.print(warning(`Not checked: ${plural(report.unchecked.length, "file")}`));
    for (const file of report.unchecked) {
      deps.print(`  ${file.path}  ${secondary(SKIPPED_LINK_FILE_REASONS[file.reason])}`);
    }
  }
  // Repeated at the end, where a long list leaves it; a lone total needs no repeat.
  if (report.links.length > 0 || report.unchecked.length > 0) {
    deps.print("");
    deps.print(total);
  }
  return true;
}

export async function linksBroken(): Promise<boolean> {
  let nestRootPath: string;
  try {
    nestRootPath = await requireNestRoot();
  } catch (error) {
    console.error(danger(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
    return false;
  }
  const success = await runBrokenLinksCommand({
    nestRootPath,
    print: resultsOutput().print,
    printError: (line) => console.error(line),
  });
  if (!success) process.exitCode = 1;
  return success;
}
