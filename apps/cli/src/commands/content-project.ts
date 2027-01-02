import { basename, posix, resolve } from "node:path";
import {
  checkTypedPage,
  createProjectAction,
  findNidoNestRoot,
  pageNamingFromSettings,
  requireChildProjectName,
  runAction,
  type PageNaming,
  type PageNode,
  type ProjectLifecycleOptions,
  type ProjectSubtype,
} from "@nido/core";
import { getCliIcons, iconValue, type CliIconMode } from "../ui/icons.js";
import { danger, secondary, successStrong } from "../ui/style.js";
import { formatCliPath, formatTypeAnnotation } from "./content-format.js";
import { cliSettings } from "./content-view.js";
import { turnsIn } from "../nest-turn.js";
import { createFailure } from "./create-failure.js";

type ProjectCommandDeps = {
  rootPath: string;
  /** How a new Project's title becomes its folder's name; the defaults when left out. */
  naming?: PageNaming;
  print(line: string): void;
  printError(line: string): void;
  iconMode?: CliIconMode;
};

export function isProjectSubtype(value: unknown): value is ProjectSubtype {
  return (
    value === "general" || value === "software" || value === "research" || value === "lightweight"
  );
}

type CreatedProject = {
  id: string;
  page: Pick<PageNode, "path" | "pagePath">;
  subtype: ProjectSubtype;
};

async function createProjectIn(
  rootPath: string,
  folder: string,
  title: string,
  { subtype = "general", naming }: ProjectLifecycleOptions = {},
  printError: (line: string) => void,
): Promise<CreatedProject> {
  await checkTypedPage(rootPath, folder, title, naming);
  const inTurn = turnsIn({
    nestRoot: await findNidoNestRoot(resolve(rootPath, folder)),
    folder: rootPath,
    doing: `create \`${title}\``,
    printError,
  });
  const page = await runAction(
    createProjectAction,
    { folder, title, template: subtype },
    { folder: rootPath, naming, anyName: true, inTurn },
  );
  return { id: page.id, page, subtype };
}

function printCreatedProject(
  result: CreatedProject,
  print: (line: string) => void,
  rootPath: string,
  iconMode: CliIconMode = "auto",
): void {
  const icons = getCliIcons(iconMode);
  print(
    `${successStrong(iconValue(icons.success, "Created"))}: ${iconValue(
      icons.project,
      formatCliPath(result.page.path, rootPath),
    )} ${formatTypeAnnotation("Project")}`,
  );
  print(`${secondary("Template:")} ${secondary(result.subtype)}`);
  print(
    `${secondary("Page path:")} ${iconValue(icons.page, formatCliPath(result.page.pagePath, rootPath))}`,
  );
  print(`${secondary("ID:")} ${secondary(result.id)}`);
}

export async function runCreateProjectCommand(
  inputPath: string,
  subtype: ProjectSubtype,
  deps: ProjectCommandDeps & {
    create?: (
      rootPath: string,
      inputPath: string,
      options?: ProjectLifecycleOptions,
    ) => Promise<CreatedProject>;
  },
): Promise<boolean> {
  try {
    const create: typeof deps.create =
      deps.create ??
      ((rootPath, path, options) =>
        createProjectIn(rootPath, posix.dirname(path), basename(path), options, deps.printError));
    const result = await create(deps.rootPath, inputPath, { subtype, naming: deps.naming });
    printCreatedProject(result, deps.print, deps.rootPath, deps.iconMode);
    return true;
  } catch (error) {
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, createFailure("Create Project", error))),
    );
    return false;
  }
}

export async function runCreateChildProjectCommand(
  parentPath: string,
  childName: string,
  subtype: ProjectSubtype,
  deps: ProjectCommandDeps & {
    createChild?: (
      rootPath: string,
      parentPath: string,
      childName: string,
      options?: ProjectLifecycleOptions,
    ) => Promise<CreatedProject>;
  },
): Promise<boolean> {
  try {
    const createChild: typeof deps.createChild =
      deps.createChild ??
      (async (rootPath, folder, title, options) => {
        requireChildProjectName(title);
        return createProjectIn(rootPath, folder, title, options, deps.printError);
      });
    const result = await createChild(deps.rootPath, parentPath, childName, {
      subtype,
      naming: deps.naming,
    });
    printCreatedProject(result, deps.print, deps.rootPath, deps.iconMode);
    deps.print(
      `${secondary("In:")} ${iconValue(
        getCliIcons(deps.iconMode).directory,
        formatCliPath(parentPath),
      )}`,
    );
    return true;
  } catch (error) {
    deps.printError(
      danger(iconValue(getCliIcons(deps.iconMode).warning, createFailure("Create Project", error))),
    );
    return false;
  }
}

async function runDefaultProjectCreate(
  inputPath: string,
  subtype: ProjectSubtype,
  iconMode: CliIconMode,
  parentPath?: string,
): Promise<void> {
  const deps = {
    rootPath: process.cwd(),
    naming: pageNamingFromSettings(await cliSettings(process.env)),
    print: (line: string) => console.log(line),
    printError: (line: string) => console.error(line),
    iconMode,
  };
  const ok = parentPath
    ? await runCreateChildProjectCommand(parentPath, inputPath, subtype, deps)
    : await runCreateProjectCommand(inputPath, subtype, deps);
  if (!ok) process.exitCode = 1;
}

export async function contentCreateProject(
  inputPath: string,
  subtype: ProjectSubtype,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  await runDefaultProjectCreate(inputPath, subtype, iconMode);
}

export async function contentCreateChildProject(
  parentPath: string,
  childName: string,
  subtype: ProjectSubtype,
  iconMode: CliIconMode = "auto",
): Promise<void> {
  await runDefaultProjectCreate(childName, subtype, iconMode, parentPath);
}
