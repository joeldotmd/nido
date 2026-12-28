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
 * Makes a page titled "Untitled" in a folder at once, its folder numbered when the name is taken,
 * and opens it with its title selected, ready to type over (`PageTitleField`), then runs
 * `onOpened`. Why Core refused shows in a toast, and `onFailed` runs. Every "New page" makes its
 * page through this: `busy` is true while one is being made.
 */
export function useNewPage(): {
  newPage(folder: SeenPath, onOpened?: () => void, onFailed?: () => void): void;
  busy: boolean;
} {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);

  const newPage = (folder: SeenPath, onOpened?: () => void, onFailed?: () => void) =>
    create.mutate(
      { kind: "page", folder },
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
