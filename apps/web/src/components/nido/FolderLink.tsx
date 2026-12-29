import { Link, useRouter } from "@tanstack/react-router";
import type { ComponentProps, ReactElement } from "react";
import { pathLink } from "@/routes/item-address";
import { ItemContextMenu } from "./ItemContextMenu";
import { useNewTabLink, useOpenInPanel } from "./open-item";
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

/**
 * Use this menu when only the folder path is known, including `.` for the top of the Nest. It offers
 * Open in new tab, Open in…, and Copy link. The folder’s row and page have the full menu.
 */
export function FolderPathMenu({
  path,
  name,
  children,
}: {
  path: string;
  name: string;
  children: ReactElement;
}) {
  const router = useRouter();
  const link = pathLink(useWorkspace().nestParam, path);
  const { openInNewTab } = useNewTabLink({ path }, link);
  const openIn = useOpenInPanel({ path }, link);
  return (
    <ItemContextMenu
      label={`Actions for ${name}`}
      onOpenInNewTab={openInNewTab}
      onOpenIn={openIn}
      link={() => router.buildLocation(link).publicHref}
    >
      {children}
    </ItemContextMenu>
  );
}
