import { UiIcon } from "@nido/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { collectionKeys } from "@/api/collection-queries";
import { useCreateItem } from "@/api/create-queries";
import type { SeenPath } from "@/api/readings";
import { createError } from "../new-item/new-item-sentences";
import { useWorkspace } from "../workspace-context";
import { CellInput } from "./CellInput";

/**
 * The table's last row. New adds an empty row above it with its title to type; Enter or clicking away
 * makes a page with that title in the Collection at `folder`. A blank title makes nothing.
 */
export function NewItemRow({
  folder,
  columns,
}: {
  /** The Collection's path and when it was read, as the Collection can move meanwhile. */
  folder: SeenPath;
  columns: number;
}) {
  const { nest } = useWorkspace();
  const client = useQueryClient();
  const create = useCreateItem(nest.id);
  const [title, setTitle] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLTableRowElement>(null);
  const refocus = useRef(false);

  const close = (keepFocus: boolean) => {
    refocus.current = keepFocus;
    setTitle(null);
    setProblem(null);
  };
  useEffect(() => {
    if (title !== null || !refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [title]);

  const make = async (left: boolean) => {
    const name = title?.trim() ?? "";
    if (name === "") return close(!left);
    // Refused already: leaving the field doesn't ask again, only an edit or Enter does.
    if (left && problem !== null) return;
    setBusy(true);
    try {
      await create.mutateAsync({ kind: "page", folder, name });
      // The typed row stays until the view has the page, so it doesn't blink out and back.
      await client.invalidateQueries({ queryKey: collectionKeys.views(nest.id, folder.path) });
      // Don't move focus back to New if another control gained focus while the page was being
      // created.
      const { activeElement } = document;
      const isHere = activeElement === document.body || row.current?.contains(activeElement);
      close(!left && isHere === true);
    } catch (error) {
      setProblem(createError(error, { folder: folder.path, name, nestName: nest.displayName }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {title === null ? null : (
        <tr ref={row}>
          <td className="border-border relative h-(--control-height) border-r border-b p-0 font-medium">
            <CellInput
              label="Title"
              value={title}
              error={problem}
              busy={busy}
              onChange={(typed) => {
                setTitle(typed);
                setProblem(null);
              }}
              onSend={(left) => void make(left)}
              onCancel={() => {
                // The page is being made already.
                if (!busy) close(true);
              }}
            />
          </td>
          {Array.from({ length: columns - 1 }, (_, index) => (
            <td key={index} className="border-border border-r border-b last:border-r-0" />
          ))}
        </tr>
      )}
      <tr>
        <td colSpan={columns} className="border-border border-b p-0">
          <button
            ref={button}
            type="button"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring h-(--control-height) w-full outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-inset"
            disabled={busy}
            onClick={() => setTitle((typed) => typed ?? "")}
          >
            <span className="sticky left-2.5 flex w-max items-center gap-1.5">
              <UiIcon icon="ui.action.add" size="text" />
              New
            </span>
          </button>
        </td>
      </tr>
    </>
  );
}
