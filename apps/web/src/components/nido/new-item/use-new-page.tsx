import { toast } from "@nido/ui";
import { useCreateItem } from "@/api/create-queries";
import { pathLink } from "@/routes/item-address";
import { InlineCodeText } from "../InlineCodeText";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import { createError } from "./new-item-sentences";

/**
 * Makes a Page called "Untitled" in a folder at once, numbered when the name is taken, and opens
 * it, then runs `onOpened`. Why Core refused shows in a toast. Every "New page" makes its Page
 * through this: `busy` is true while one is being made.
 */
export function useNewPage(): {
  newPage(folder: string, onOpened?: () => void): void;
  busy: boolean;
} {
  const { nest, nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const create = useCreateItem(nest.id);

  const newPage = (folder: string, onOpened?: () => void) =>
    create.mutate(
      { kind: "page", folder },
      {
        onSuccess: ({ path }) => {
          openInWorkspace({ path }, pathLink(nestParam, path));
          onOpened?.();
        },
        onError: (failure) => {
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
