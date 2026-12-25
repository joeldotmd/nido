import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { pathLink } from "@/routes/item-address";
import { useNewTabLink } from "./open-item";
import { useWorkspace } from "./workspace-context";

/**
 * A link to a folder of this Nest by its path. It opens the folder here, or in a new tab as
 * `useNewTabLink` says. Other props, such as a `Button asChild`'s, go to the link.
 */
export function FolderLink({
  path,
  ...props
}: { path: string } & Omit<ComponentProps<"a">, "href">) {
  const link = pathLink(useWorkspace().nestParam, path);
  const { handlers } = useNewTabLink({ path }, link);
  return <Link {...props} {...link} {...handlers} />;
}
