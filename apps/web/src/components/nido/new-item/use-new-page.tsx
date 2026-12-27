import { toast } from "@nido/ui";
import { useCreateItem } from "@/api/create-queries";
import { readingOf } from "@/api/readings";
import { pathLink } from "@/routes/item-address";
import { InlineCodeText } from "../InlineCodeText";
import { selectTitleWhenShown } from "../new-page-title";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import { createError } from "./new-item-sentences";
import type { SeenPath } from "@/api/readings";

/**
 * Create an untitled page or Collection and open it with the title selected. If the folder name is
 * taken, Nido adds a number. Call `onOpened` on success or `onFailed` on failure.
 */
export function useNewPage(kind: "page" | "collection" = "page"): {
  newPage(folder: SeenPath, onOpened?: () => void, onFailed?: () => void): void;
  busy: boolean;
} {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);

  const newPage = (folder: SeenPath, onOpened?: () => void, onFailed?: () => void) =>
    create.mutate(
      { kind, folder },
      {
        onSuccess: (created) => {
          const { path } = created;
          selectTitleWhenShown(nest.id, path);
          openInWorkspace({ path }, pathLink(nestParam, path, readingOf(created)));
          onOpened?.();
        },
        onError: (failure) => {
          onFailed?.();
          const message = createError(failure, {
            folder: folder.path,
            name: "Untitled",
            nestName: nest.displayName,
          });
          if (message === null) return;
          toast.add({
            title: <InlineCodeText message={message} />,
            description: undefined,
            timeout: undefined,
          });
        },
      },
    );
  return { newPage, busy: create.isPending };
}
