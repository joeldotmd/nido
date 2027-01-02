import {
  createFileAction,
  createFolderAction,
  createMarkdownAction,
  findNidoNestRoot,
  runAction,
  typedItemPlace,
  type FilesystemCreationKind,
  type FilesystemCreationResult,
} from "@nido/core";
import {
  cliPathFrom,
  directoryTypeLabel,
  formatTypeAnnotation,
  type CliPlatform,
} from "./content-format.js";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger, successStrong } from "../ui/style.js";
import { turnsIn } from "../nest-turn.js";
import { resolve } from "node:path";
import { createFailure } from "./create-failure.js";

type FilesystemCreateDeps = {
  rootPath: string;
  print(line: string): void;
  printError(line: string): void;
  platform?: CliPlatform;
  iconMode?: CliIconMode;
};

type CreateFunction = (rootPath: string, inputPath: string) => Promise<FilesystemCreationResult>;

const ACTIONS = {
  container: createFolderAction,
  file: createFileAction,
  markdown: createMarkdownAction,
};

async function createTyped(
  kind: FilesystemCreationKind,
  rootPath: string,
  inputPath: string,
  printError: (line: string) => void,
): Promise<FilesystemCreationResult> {
  const place = await typedItemPlace(kind, rootPath, inputPath);
  const inTurn = turnsIn({
    nestRoot: await findNidoNestRoot(resolve(rootPath, place.folder)),
    folder: rootPath,
    doing: `create \`${inputPath}\``,
    printError,
  });
  const context = { folder: rootPath, anyName: true, inTurn };
  return { kind, path: (await runAction(ACTIONS[kind], place, context)).path };
}

function createdLabel(
  result: FilesystemCreationResult,
  rootPath: string,
  platform: CliPlatform,
  iconMode: CliIconMode,
): string {
  const icons = getCliIcons(iconMode);
  const path = cliPathFrom(rootPath, result.path);
  if (result.kind === "container") {
    return iconValue(
      icons.directory,
      `${path} ${formatTypeAnnotation(directoryTypeLabel(platform))}`,
    );
  }
  if (result.kind === "markdown") {
    return iconValue(icons.page, `${path} ${formatTypeAnnotation("Page · Standalone Markdown")}`);
  }
  return iconValue(icons.file, `${path} ${formatTypeAnnotation("File")}`);
}

export async function runCreateFilesystemCommand(
  kind: FilesystemCreationKind,
  inputPath: string,
  deps: FilesystemCreateDeps & { create?: CreateFunction },
): Promise<boolean> {
  try {
    const create =
      deps.create ?? ((rootPath, path) => createTyped(kind, rootPath, path, deps.printError));
    const result = await create(deps.rootPath, inputPath);
    deps.print(
      `${successStrong(iconValue(getCliIcons(deps.iconMode).success, "Created"))}: ${createdLabel(
        result,
        deps.rootPath,
        deps.platform ?? process.platform,
        deps.iconMode ?? "auto",
      )}`,
    );
    return true;
  } catch (error) {
    deps.printError(
      danger(
        iconValue(
          getCliIcons(deps.iconMode).warning,
          createFailure(`Create ${kind === "container" ? "folder" : kind}`, error),
        ),
      ),
    );
    return false;
  }
}

async function runDefaultFilesystemCreate(
  kind: FilesystemCreationKind,
  inputPath: string,
  iconMode: CliIconMode,
): Promise<void> {
  const success = await runCreateFilesystemCommand(kind, inputPath, {
    rootPath: process.cwd(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    iconMode,
  });
  if (!success) process.exitCode = 1;
}

export async function createContainerContent(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  await runDefaultFilesystemCreate("container", inputPath, iconMode);
}

export async function createFileContent(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  await runDefaultFilesystemCreate("file", inputPath, iconMode);
}

export async function createMarkdownContent(
  inputPath: string,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  await runDefaultFilesystemCreate("markdown", inputPath, iconMode);
}
