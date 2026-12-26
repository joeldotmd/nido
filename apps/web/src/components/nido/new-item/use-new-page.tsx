import { toast } from "@nido/ui";
import { useCreateItem } from "@/api/create-queries";
import { pathLink } from "@/routes/item-address";
import { InlineCodeText } from "../InlineCodeText";
import { useMoveActions } from "../move/move-actions";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import { createError } from "./new-item-sentences";

/**
 * Makes a Page called "Untitled" in a folder at once, numbered when the name is taken, and opens
 * it with its name in the breadcrumb as a Rename field, selected, ready to type over (where items
 * can be renamed), then runs `onOpened`. Why Core refused shows in a toast, and `onFailed` runs.
 * Every "New page" makes its Page through this: `busy` is true while one is being made.
 */
export function useNewPage(): {
  newPage(folder: string, onOpened?: () => void, onFailed?: () => void): void;
  busy: boolean;
} {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);
  const moves = useMoveActions();

  const newPage = (folder: string, onOpened?: () => void, onFailed?: () => void) =>
    create.mutate(
      { kind: "page", folder },
      {
        onSuccess: ({ path }) => {
          moves?.renameWhenShown?.(path, "breadcrumb");
          openInWorkspace({ path }, pathLink(nestParam, path));
          onOpened?.();
        },
        onError: (failure) => {
          onFailed?.();
          const message = createError(failure, {
            folder,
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
