// Build-time only: turns the installed icon packages into plain icon records for the icon data
// files. These functions are pure; the Vite plugin in ./icon-data-plugin.ts does the file I/O.
import type { IconLibraryId } from "@nido/core/icon-roles";
import type {
  IconDrawing,
  IconLibraryInfo,
  IconNode,
} from "../../../packages/ui/src/icons/icon-data-types.ts";
import { isRecord } from "../../../packages/ui/src/is-record.ts";

export type ExtractedIcon = {
  /** The main name, as saved in settings. */
  name: string;
  /** Other names that draw this icon, such as Lucide's `Home` for `House`. */
  oldNames: string[];
  /** Names that draw this icon but aren't searched, such as Lucide's `HomeIcon`. */
  hiddenNames: string[];
  tags: string[];
  drawing: IconDrawing;
};

export type ExtractedLibrary = IconLibraryInfo & {
  library: IconLibraryId;
  icons: ExtractedIcon[];
};

const EXPORT_LINE = /export \{([^}]*)\} from '\.\/([^']+)\.m?js';/g;

/** `export { default as A, default as B } from './x.js';` lines → the file stem and its export names. */
export function exportGroups(indexSource: string): Array<{ file: string; names: string[] }> {
  return [...indexSource.matchAll(EXPORT_LINE)].map(([, names = "", file = ""]) => ({
    file,
    names: names
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.startsWith("default as "))
      .map((name) => name.slice("default as ".length)),
  }));
}

/** "FolderGit2" → ["folder", "git"]; "Home01Icon" → ["home"]; "menu-dots" → ["menu", "dots"]. */
export function nameWords(name: string): string[] {
  const parts = name.includes("-")
    ? name.split("-")
    : (name.replace(/Icon$/, "").match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []);
  return parts
    .map((part) => part.toLowerCase())
    .filter((part) => part !== "" && !/^\d+$/.test(part));
}

/** "folder-git-2" → "FolderGit2". */
function pascalCase(kebab: string): string {
  return kebab
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** Copies one `[tag, attrs]` node, dropping React's `key` and checking every value is plain. */
function cleanNode(node: unknown, where: string): IconNode {
  if (!Array.isArray(node) || typeof node[0] !== "string" || !isRecord(node[1])) {
    throw new Error(`${where}: expected a [tag, attrs] node.`);
  }
  return [node[0], cleanAttrs(node[1], where)];
}

function cleanAttrs(
  attrs: Record<string, unknown>,
  where: string,
): Record<string, string | number> {
  const clean: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "key") continue;
    if (typeof value !== "string" && typeof value !== "number") {
      throw new Error(`${where}: attribute "${name}" isn't a string or number.`);
    }
    clean[name] = value;
  }
  return clean;
}

function cleanNodes(nodes: unknown, where: string): IconNode[] {
  if (!Array.isArray(nodes)) throw new Error(`${where}: expected a list of nodes.`);
  return nodes.map((node) => cleanNode(node, where));
}

/** React elements of one icon (one element or a list) → nodes, keeping nested elements. */
export function nodesFromElements(children: unknown, where: string): IconNode[] {
  const elements = Array.isArray(children) ? children : [children];
  return elements
    .filter((element) => element !== null && element !== undefined && element !== false)
    .map((element) => {
      if (!isRecord(element) || typeof element.type !== "string" || !isRecord(element.props)) {
        throw new Error(`${where}: expected an SVG element.`);
      }
      const { children: nested, ...attrs } = element.props;
      const node: IconNode =
        nested === undefined
          ? [element.type, cleanAttrs(attrs, where)]
          : [element.type, cleanAttrs(attrs, where), nodesFromElements(nested, where)];
      return node;
    });
}

const byName = (a: ExtractedIcon, b: ExtractedIcon) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** Picks icons by main name, before their drawings load. Every icon by default. */
export type KeepIcon = (name: string) => boolean;

const everyIcon: KeepIcon = () => true;

/** Hugeicons: the main name is the file stem (`Home01Icon`); `*FreeIcons` names are dropped. */
export async function hugeiconsLibrary(
  indexSource: string,
  info: IconLibraryInfo,
  loadIcon: (file: string) => Promise<unknown>,
  keep: KeepIcon = everyIcon,
): Promise<ExtractedLibrary> {
  const icons = await Promise.all(
    exportGroups(indexSource)
      .filter(({ file }) => keep(file))
      .map(async ({ file, names }) => {
        const module = await loadIcon(file);
        return {
          name: file,
          oldNames: names.filter((name) => name !== file && !name.endsWith("FreeIcons")),
          hiddenNames: [],
          tags: [],
          drawing: cleanNodes(isRecord(module) ? module.default : undefined, `hugeicons ${file}`),
        };
      }),
  );
  return { library: "hugeicons", ...info, icons: icons.sort(byName) };
}

/**
 * Lucide: the main name is the PascalCase file stem (`House`). Decorated forms (`HouseIcon`,
 * `LucideHome`) still draw the icon but aren't searched.
 */
export async function lucideLibrary(
  indexSource: string,
  info: IconLibraryInfo,
  loadIcon: (file: string) => Promise<unknown>,
  tags: Record<string, string[]>,
  keep: KeepIcon = everyIcon,
): Promise<ExtractedLibrary> {
  const icons = await Promise.all(
    exportGroups(indexSource)
      .flatMap(({ file: path, names }) => {
        if (!path.startsWith("icons/")) return [];
        const file = path.slice("icons/".length);
        const name = pascalCase(file);
        if (!names.includes(name)) throw new Error(`lucide ${file}: no export named ${name}.`);
        return keep(name) ? [{ file, name, names }] : [];
      })
      .map(async ({ file, name, names }) => {
        const plain = names.filter(
          (other) => !other.endsWith("Icon") && !other.startsWith("Lucide"),
        );
        const decorated = (other: string) =>
          plain.some((base) => other === `${base}Icon` || other === `Lucide${base}`);
        const module = await loadIcon(file);
        const iconData = isRecord(module) ? module.__iconData : undefined;
        if (!isRecord(iconData)) throw new Error(`lucide ${file}: no __iconData export.`);
        return {
          name,
          oldNames: names.filter((other) => other !== name && !decorated(other)),
          hiddenNames: names.filter((other) => other !== name && decorated(other)),
          tags: tags[file] ?? [],
          drawing: cleanNodes(iconData.node, `lucide ${file}`),
        };
      }),
  );
  return { library: "lucide", ...info, icons: icons.sort(byName) };
}

function solarNodes(component: unknown, where: string): IconNode[] {
  const render = isRecord(component) ? component.render : undefined;
  if (typeof render !== "function") {
    throw new Error(`${where}: expected a forwardRef icon component.`);
  }
  const element: unknown = Reflect.apply(render, component, [{}, null]);
  if (!isRecord(element) || !isRecord(element.props))
    throw new Error(`${where}: expected an element.`);
  return nodesFromElements(element.props.children, where);
}

/** Solar: kebab names (`menu-dots`); only icons drawn in both Linear and Bold are kept. */
export function solarLibrary(
  info: IconLibraryInfo,
  linear: ReadonlyMap<string, unknown>,
  bold: ReadonlyMap<string, unknown>,
): ExtractedLibrary {
  const icons: ExtractedIcon[] = [];
  for (const [name, linearComponent] of linear) {
    const boldComponent = bold.get(name);
    if (boldComponent === undefined) continue;
    icons.push({
      name,
      oldNames: [],
      hiddenNames: [],
      tags: [],
      drawing: {
        linear: solarNodes(linearComponent, `solar ${name} linear`),
        bold: solarNodes(boldComponent, `solar ${name} bold`),
      },
    });
  }
  return { library: "solar", ...info, icons: icons.sort(byName) };
}
