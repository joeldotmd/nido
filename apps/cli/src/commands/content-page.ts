import {
  checkTypedPage,
  childPageFolder,
  ContentInspectError,
  createPageAction,
  findNidoNestRoot,
  inspectContent,
  materializePage,
  pageFromFileAction,
  pageNamingFromSettings,
  promoteProjectRoot,
  runAction,
  type DiscoveryEntry,
  type PageCreationResult,
  type PageLifecycleOptions,
  type ProjectPromotionResult,
  type PageNaming,
  type PageNode,
  type TitledPageOptions,
} from "@nido/core";
import { NestBusyError, turnsIn } from "../nest-turn.js";
import { createFailure } from "./create-failure.js";
import { cliSettings } from "./content-view.js";
import { dirname, posix, resolve } from "node:path";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger, secondary, success, successStrong } from "../ui/style.js";
import {
  formatCliPath,
  formatDiscoveryEntryInline,
  formatTypeAnnotation,
  type CliPlatform,
} from "./content-format.js";

type PageCommandDeps = {
  rootPath: string;
  /** How a new Page's title becomes its folder's name; the defaults when left out. */
  naming?: PageNaming;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
};

type CreatedPage = { id: string; page: Pick<PageNode, "path" | "pagePath"> };
type CreatedChildPage = CreatedPage & { parentPath: string; parentConverted: boolean };

async function createPageIn(
  rootPath: string,
  folder: string,
  title: string,
  { naming }: TitledPageOptions,
  printError: (line: string) => void,
): Promise<CreatedPage> {
  await checkTypedPage(rootPath, folder, title, naming);
  const inTurn = turnsIn({
    nestRoot: await findNidoNestRoot(resolve(rootPath, folder)),
    folder: rootPath,
    doing: `create \`${title}\``,
    printError,
  });
  const context = { folder: rootPath, naming, inTurn };
  const page = await runAction(createPageAction, { folder, title }, context);
  return { id: page.id, page };
}

/** Convert a standalone Markdown file to a folder before adding a child page. */
async function createPageUnder(
  rootPath: string,
  parentPath: string,
  title: string,
  options: TitledPageOptions,
  printError: (line: string) => void,
): Promise<CreatedChildPage> {
  const folder = await childPageFolder(rootPath, parentPath, title, options).catch(
    (error: unknown) => {
      // Keep the path so the action can name the missing folder in its error.
      if (error instanceof ContentInspectError && error.code === "not-found") return parentPath;
      throw error;
    },
  );
  if (folder === null) {
    const inTurn = turnsIn({
      nestRoot: await findNidoNestRoot(dirname(resolve(rootPath, parentPath))),
      folder: rootPath,
      doing: `create \`${title}\``,
      printError,
    });
    const context = { folder: rootPath, naming: options.naming, inTurn };
    const page = await runAction(pageFromFileAction, { path: parentPath, title }, context);
    return { id: page.id, page, parentPath: page.parentPath, parentConverted: true };
  }
  const created = await createPageIn(rootPath, folder, title, options, printError);
  return { ...created, parentPath: folder, parentConverted: false };
}

function printCreatedPage(
  result: CreatedPage,
  print: (line: string) => void,
  rootPath: string,
  iconMode: CliIconMode = "auto",
): void {
  const icons = getCliIcons(iconMode);
  print(
    `${successStrong(iconValue(icons.success, "Created"))}: ${iconValue(
      icons.page,
      formatCliPath(result.page.path, rootPath),
    )} ${formatTypeAnnotation("Page")}`,
  );
  print(
    `${secondary("Page path:")} ${iconValue(icons.page, formatCliPath(result.page.pagePath, rootPath))}`,
  );
  print(`${secondary("ID:")} ${secondary(result.id)}`);
}

/**
 * `inputPath`'s last part is the new Page's title, which names its folder; the parts before it are
 * the folder it goes in, which must exist.
 */
export async function runCreatePageCommand(
  inputPath: string,
  deps: PageCommandDeps & {
    create?: (
      rootPath: string,
      folderPath: string,
      title: string,
      options?: TitledPageOptions,
    ) => Promise<CreatedPage>;
  },
): Promise<boolean> {
  try {
    const create: typeof deps.create =
      deps.create ??
      ((rootPath, folder, title, options = {}) =>
        createPageIn(rootPath, folder, title, options, deps.printError));
    const slash = inputPath.lastIndexOf("/");
    const folder = slash === -1 ? "." : posix.normalize(inputPath.slice(0, slash) || ".");
    printCreatedPage(
      await create(deps.rootPath, folder, inputPath.slice(slash + 1), { naming: deps.naming }),
      deps.print,
      deps.rootPath,
      deps.iconMode,
    );
    return true;
  } catch (error) {
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, createFailure("Create page", error))),
    );
    return false;
  }
}

export async function runConvertContentCommand(
  targetPath: string,
  targetType: string,
  deps: PageCommandDeps & {
    inspect?: (rootPath: string, inputPath: string) => Promise<DiscoveryEntry>;
    convertPage?: (
      rootPath: string,
      inputPath: string,
      options?: PageLifecycleOptions,
    ) => Promise<PageCreationResult>;
    convertProject?: (rootPath: string, inputPath: string) => Promise<ProjectPromotionResult>;
  },
): Promise<boolean> {
  try {
    const normalizedType = targetType.toLowerCase();
    if (normalizedType !== "page" && normalizedType !== "project") {
      throw new Error(
        `Unsupported conversion type: "${targetType}". Supported types: page, project`,
      );
    }

    const inTurn = turnsIn({
      nestRoot: await findNidoNestRoot(resolve(deps.rootPath, targetPath)),
      doing: `convert \`${targetPath}\``,
      printError: deps.printError,
    });
    // Converting to a Project rewrites `page.md` without checking for edits since the read, so
    // block saves until it finishes. Uploads can continue because conversion moves nothing.
    return await inTurn({ kind: "alone", paths: () => [] }, async () => {
      const inspect =
        deps.inspect ?? ((rootPath, inputPath) => inspectContent(rootPath, inputPath));
      const source = await inspect(deps.rootPath, targetPath);
      if (normalizedType === "page" && "kind" in source && source.kind === "page") {
        deps.print(
          `${success("Already a page")}: ${formatDiscoveryEntryInline(
            source,
            deps.platform ?? process.platform,
            deps.iconMode,
          )}`,
        );
        deps.print(`${secondary("Changes:")} ${secondary("None")}`);
        return true;
      }

      if (normalizedType === "project") {
        if (!("kind" in source) || (source.kind !== "container" && source.kind !== "page")) {
          throw new Error(
            `Unable to convert ${formatDiscoveryEntryInline(
              source,
              deps.platform ?? process.platform,
              deps.iconMode,
            )} to Project`,
          );
        }
        const convertProject = deps.convertProject ?? promoteProjectRoot;
        const result = await convertProject(deps.rootPath, targetPath);
        if (result.reused) {
          deps.print(
            `${success("Already a Project")}: ${iconValue(
              getCliIcons(deps.iconMode).project,
              formatCliPath(result.page.path, deps.rootPath),
            )} ${formatTypeAnnotation("Project")}`,
          );
          deps.print(`${secondary("Changes:")} ${secondary("None")}`);
          return true;
        }
        deps.print(
          `${successStrong("Converted")}: ${formatDiscoveryEntryInline(
            source,
            deps.platform ?? process.platform,
            deps.iconMode,
          )} -> ${iconValue(getCliIcons(deps.iconMode).project, formatCliPath(result.page.path, deps.rootPath))} ${formatTypeAnnotation(
            "Project",
          )}`,
        );
        deps.print(`${secondary("ID:")} ${secondary(result.id)}`);
        return true;
      }

      if (!("kind" in source) || source.kind !== "container") {
        throw new Error(
          `Unable to convert ${formatDiscoveryEntryInline(
            source,
            deps.platform ?? process.platform,
            deps.iconMode,
          )} to a page`,
        );
      }

      const convertPage = deps.convertPage ?? materializePage;
      const result = await convertPage(deps.rootPath, targetPath);
      deps.print(
        `${successStrong("Converted")}: ${formatDiscoveryEntryInline(
          source,
          deps.platform ?? process.platform,
          deps.iconMode,
        )} -> ${formatDiscoveryEntryInline(
          result.page,
          deps.platform ?? process.platform,
          deps.iconMode,
        )}`,
      );
      deps.print(
        `${secondary("Page path:")} ${iconValue(
          getCliIcons(deps.iconMode).page,
          formatCliPath(result.page.pagePath, deps.rootPath),
        )}`,
      );
      deps.print(`${secondary("ID:")} ${secondary(result.id)}`);
      return true;
    });
  } catch (error) {
    deps.printError(
      danger(
        iconValue(
          getCliIcons(deps.iconMode).warning,
          error instanceof NestBusyError
            ? error.message
            : `Convert failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      ),
    );
    return false;
  }
}

export async function runCreateChildPageCommand(
  parentPath: string,
  childName: string,
  deps: PageCommandDeps & {
    createChild?: (
      rootPath: string,
      parentPath: string,
      title: string,
      options?: TitledPageOptions,
    ) => Promise<CreatedChildPage>;
  },
): Promise<boolean> {
  try {
    const createChild: typeof deps.createChild =
      deps.createChild ??
      ((rootPath, parentPath, title, options = {}) =>
        createPageUnder(rootPath, parentPath, title, options, deps.printError));
    const result = await createChild(deps.rootPath, parentPath, childName, {
      naming: deps.naming,
    });
    const icons = getCliIcons(deps.iconMode);
    printCreatedPage(result, deps.print, deps.rootPath, deps.iconMode);
    deps.print(
      `${secondary("In:")} ${iconValue(icons.directory, formatCliPath(result.parentPath, deps.rootPath))}`,
    );
    if (result.parentConverted) {
      deps.print(
        `${secondary("Converted existing page:")} ${success(iconValue(icons.success, "Yes"))}`,
      );
    }
    return true;
  } catch (error) {
    deps.printError(
      danger(
        iconValue(getCliIcons(deps.iconMode).warning, createFailure("Create child page", error)),
      ),
    );
    return false;
  }
}

export async function contentCreatePage(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const success = await runCreatePageCommand(inputPath, {
    rootPath: process.cwd(),
    naming: pageNamingFromSettings(await cliSettings(process.env)),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
}

export async function contentConvert(
  targetPath: string,
  targetType: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const success = await runConvertContentCommand(targetPath, targetType, {
    rootPath: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    platform: process.platform,
    iconMode,
  });
  if (!success) process.exitCode = 1;
}

export async function contentCreateChildPage(
  parentPath: string,
  childName: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  const success = await runCreateChildPageCommand(parentPath, childName, {
    rootPath: process.cwd(),
    naming: pageNamingFromSettings(await cliSettings(process.env)),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
}
