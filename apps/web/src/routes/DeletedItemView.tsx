import { Link, useCanGoBack, useRouter } from "@tanstack/react-router";
import { useNests } from "@/api/content-queries";
import { Button } from "@nido/ui";
import { InlineCode } from "@/components/nido/code/InlineCode";
import { itemLocation } from "@/components/nido/item-labels";
import { FolderLink } from "@/components/nido/FolderLink";
import { useWorkspace } from "@/components/nido/workspace-context";
import { parentPath } from "@/lib/nest-path";
import { pathLink } from "./item-address";
import { NotFoundView } from "./NotFoundView";

/** Where a deleted item was: its Nest, by ID and by address, and its last path there. */
export type DeletedItem = { nestId: string; nest: string; path: string };

/** The folder `path` was in, as a path that starts with the Nest's name (`Personal / notes`). */
export function deletedFromPlace(path: string, nestName: string): string {
  const folder = itemLocation(path, nestName);
  return parentPath(path) === "." ? folder : `${nestName} / ${folder}`;
}

/**
 * Shown in place of a deleted item. `nearest` is the closest folder that still exists, usually the
 * one it was in.
 */
export function DeletedItemView({ item, nearest }: { item: DeletedItem; nearest: string }) {
  const { nest, nestParam } = useWorkspace();
  const nests = useNests();
  const nestName =
    item.nestId === nest.id
      ? nest.displayName
      : nests.data?.nests.find(({ id }) => id === item.nestId)?.displayName;
  const canGoBack = useCanGoBack();
  const router = useRouter();

  const destination = pathLink(item.nest, nearest);
  const label = nearest === parentPath(item.path) ? "Open parent folder" : "Open nearest folder";

  return (
    <NotFoundView
      actions={
        <>
          {canGoBack ? <Button onClick={() => router.history.back()}>Go back</Button> : null}
          <Button asChild variant={canGoBack ? "outline" : "default"}>
            {/* The opener keeps this Nest's tabs; another Nest's folder opens as a plain link. */}
            {item.nest === nestParam ? (
              <FolderLink path={nearest}>{label}</FolderLink>
            ) : (
              <Link {...destination}>{label}</Link>
            )}
          </Button>
        </>
      }
    >
      {nestName ? (
        <>
          This item was deleted from{" "}
          <InlineCode>{deletedFromPlace(item.path, nestName)}</InlineCode>.
        </>
      ) : parentPath(item.path) === "." ? (
        // Another Nest whose name isn't known yet: its folder is named, and the Nest isn't.
        "This item was deleted from another Nest's top folder."
      ) : (
        <>
          This item was deleted from <InlineCode>{itemLocation(item.path, "")}</InlineCode> in
          another Nest.
        </>
      )}
    </NotFoundView>
  );
}
