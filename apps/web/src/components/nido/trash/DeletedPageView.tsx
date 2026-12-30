import type { ItemSummary, PageDocument } from "@nido/core/content-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@nido/ui";
import { contentKeys } from "@/api/content-queries";
import { readingOf } from "@/api/readings";
import { parentPath } from "@/lib/nest-path";
import { InlineCodeText } from "../InlineCodeText";
import { MessageLines } from "../MessageLines";
import { ItemPage } from "../ItemPage";
import type { ItemAddress } from "../known-item";
import { restoreKeptPage } from "../page/kept-page";
import { useWorkspace } from "../workspace-context";
import { TrashBar, TrashBarRestore } from "./TrashBar";
import { trashError } from "./trash-sentences";
import { restoredText } from "./use-restore";

/** The bar's words: the ones Nido read out to screen readers for a deleted item (08.04). */
const DELETED = "This item was deleted.";

/**
 * A Page whose file was deleted outside Nido while it was open. It stays in its tab as the editor
 * last had it, read-only, under the red bar. "Restore" puts the file back with that text, from the
 * trash if it's there, and beside whatever has its name now as "name (restored)", without asking.
 * A failed restore leaves the bar.
 */
export function DeletedPageView({
  item,
  address,
}: {
  item: ItemSummary & { id: string };
  address: ItemAddress;
}) {
  const { nest } = useWorkspace();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const toastId = `restore-${item.id}`;

  async function onRestore() {
    setPending(true);
    const target = { nestId: nest.id, id: item.id, path: item.path, seen: readingOf(item) };
    const documentKey = contentKeys.pageDocument(nest.id, item.path);
    try {
      const outcome = await restoreKeptPage(
        target,
        queryClient.getQueryData<PageDocument>(documentKey),
      );
      if (outcome.status === "failed") {
        toast.add({
          id: toastId,
          title: <InlineCodeText message={outcome.message} />,
          description: undefined,
          timeout: 0,
        });
        return;
      }
      if (outcome.status === "restored") {
        toast.add({
          id: toastId,
          title: <InlineCodeText message={restoredText(outcome.path, outcome.beside)} />,
          description: undefined,
          timeout: undefined,
        });
        void queryClient.invalidateQueries({
          queryKey: [...contentKeys.nest(nest.id), "folder", parentPath(outcome.path)],
        });
      }
      // The Page is read anew where it is now, not from the document it had before.
      queryClient.removeQueries({ queryKey: documentKey, exact: true });
      void queryClient.invalidateQueries({ queryKey: ["item"] });
    } catch (error) {
      toast.add({
        id: toastId,
        title: (
          <MessageLines message={trashError(error, item.path, { nestName: nest.displayName })} />
        ),
        description: undefined,
        timeout: 0,
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <ItemPage
      item={item}
      address={address}
      mode={undefined}
      onModeChange={() => undefined}
      deleted={{
        bar: (
          <TrashBar line={DELETED}>
            <TrashBarRestore disabled={pending} onRestore={() => void onRestore()} />
          </TrashBar>
        ),
      }}
    />
  );
}
