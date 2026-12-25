import { baseName } from "@/lib/nest-path";
import type { Breadcrumb } from "./Breadcrumbs";
import { ancestorPaths } from "./item-labels";

/**
 * The Nest, each folder above the item, then the item as `label`. The Nest's top folder is the
 * Nest's crumb alone.
 */
export function itemCrumbs(nestName: string, path: string, label: string): Breadcrumb[] {
  if (path === ".") return [{ label: nestName }];
  return [
    { label: nestName, path: "." },
    ...ancestorPaths(path).map((folder) => ({ label: baseName(folder), path: folder })),
    { label },
  ];
}
