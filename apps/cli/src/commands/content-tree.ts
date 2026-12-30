import {
  ContentInspectError,
  runAction,
  treeAction,
  type ContentTraversalOptions,
  type ContentTreeEvent,
} from "@nido/core";
import {
  formatContentTraversalSummary,
  formatContentTreeEntry,
  type CliPlatform,
} from "./content-format.js";
import { contentView, warnOnStderr, type ContentView, type ViewFlags } from "./content-view.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { resultsOutput } from "../ui/results-output.js";
import { danger } from "../ui/style.js";

export type ContentTreeCliOptions = {
  maxDepth?: number;
  maxEntries?: number;
  includeInternal?: boolean;
  all?: boolean;
};

export type ContentTreeCommandDeps = {
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
  /** The hidden-file rules and sort order to show the tree with. Without it, Core's defaults. */
  view?: () => Promise<ContentView>;
  streamTree?: (
    rootPath: string,
    inputPath: string,
    options?: ContentTraversalOptions,
  ) => AsyncGenerator<ContentTreeEvent>;
};

function resolvedTraversalOptions(
  options: ContentTreeCliOptions,
  view: ContentView | undefined,
): ContentTraversalOptions {
  return {
    ...view,
    ...(options.maxDepth !== undefined
      ? { maxDepth: options.maxDepth }
      : options.all
        ? { maxDepth: 32 }
        : {}),
    ...(options.maxEntries !== undefined
      ? { maxEntries: options.maxEntries }
      : options.all
        ? { maxEntries: 10_000 }
        : {}),
    includeSystem: options.includeInternal ?? false,
    includeRepositoryInternal: options.includeInternal ?? false,
  };
}

export async function runContentTreeCommand(
  inputPath: string,
  deps: ContentTreeCommandDeps,
  options: ContentTreeCliOptions = {},
): Promise<boolean> {
  try {
    const view = await deps.view?.();
    const traversalOptions = resolvedTraversalOptions(options, view);

    const show = (event: ContentTreeEvent) => {
      if (event.kind === "entry") {
        deps.print(
          formatContentTreeEntry(
            event.entry,
            event.depth,
            event.ignored,
            deps.platform,
            deps.iconMode,
            {
              ancestorHasNextSibling: event.ancestorHasNextSibling,
              isLastSibling: event.isLastSibling,
            },
            event.revealedBy,
          ),
        );
        return;
      }

      for (const line of formatContentTraversalSummary(event.summary, deps.iconMode)) {
        deps.print(line);
      }
    };

    if (deps.streamTree) {
      for await (const event of deps.streamTree(deps.rootPath, inputPath, traversalOptions)) {
        show(event);
      }
      return true;
    }
    await runAction(
      treeAction,
      {
        path: inputPath,
        depth: traversalOptions.maxDepth,
        maxEntries: traversalOptions.maxEntries,
        includeInternal: options.includeInternal,
        types: view?.types,
      },
      {
        folder: deps.rootPath,
        hidden: view?.hidden,
        sortOrder: view?.sortOrder,
        onTreeEvent: show,
      },
    );
    return true;
  } catch (error) {
    const message =
      error instanceof ContentInspectError || error instanceof Error
        ? error.message
        : "Unknown content tree error";
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, `Content tree failed: ${message}`)),
    );
    return false;
  }
}

export async function contentTree(
  inputPath: string,
  iconMode: CliIconMode = "auto",
  options: ContentTreeCliOptions = {},
  flags: ViewFlags = {},
): Promise<void> {
  const rootPath = process.cwd();
  const success = await runContentTreeCommand(
    inputPath,
    {
      rootPath,
      print: resultsOutput(iconMode).print,
      printError: (line) => console.error(line),
      iconMode,
      view: () => contentView(rootPath, flags, process.env, warnOnStderr(iconMode)),
    },
    options,
  );
  if (!success) process.exitCode = 1;
}
