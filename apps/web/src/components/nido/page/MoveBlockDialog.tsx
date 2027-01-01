import type { Editor } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { pathLink } from "@/routes/item-address";
import { useSettings } from "@/settings/settings-context";
import { MoveToDialog } from "../move/MoveToDialog";
import { useOpenInWorkspace } from "../open-item";
import { useWorkspace } from "../workspace-context";
import type { Blocks } from "./block-actions";
import { pickBlocks, pickedBlocks } from "./block-handle";
import { moveBlock, notInFile } from "./move-block";
import { showNotMoved } from "./move-block-messages";
import { BLOCK_CHANGED, type Reason } from "./move-block-sentences";
import { savedBlock } from "./saved-block";
import type { PageSaving } from "./use-page-saving";

/**
 * Save pending edits when Move to opens. Keep the block highlighted and track it through external
 * edits. If the block disappears or the save fails, close the dialog and explain why.
 */
export function MoveBlockDialog({
  editor,
  saving,
  blocks,
  onClosed,
}: {
  editor: Editor;
  saving: PageSaving;
  blocks: Blocks;
  /** Called once the window has finished closing. */
  onClosed(): void;
}) {
  const { nestParam } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  const [open, setOpen] = useState(true);
  const { snapshot } = useSettings();
  const settings = useRef(snapshot);
  useEffect(() => {
    settings.current = snapshot;
  }, [snapshot]);
  const [title, setTitle] = useState<string | null | undefined>(undefined);
  /** Stop tracking the block once the move starts or the dialog closes. */
  const done = useRef(false);
  // Keep the original block selection and save queue for this dialog.
  const [opened] = useState({ blocks, saving });

  useEffect(() => {
    let left = false;
    const giveUp = (why: Reason) => {
      if (left || done.current) return;
      done.current = true;
      showNotMoved(why);
      setOpen(false);
    };
    // Restore the highlight that the block menu cleared on close.
    editor.view.dispatch(pickBlocks(editor.state, opened.blocks));
    const followed = () => {
      if (pickedBlocks(editor.state) === null) giveUp(BLOCK_CHANGED);
    };
    editor.on("transaction", followed);
    void savedBlock(editor, opened.saving.target).then(async (saved) => {
      if (saved === null) return giveUp(notInFile(editor));
      const { newPageTitle } = await import("./new-page-title");
      if (!left) setTitle(newPageTitle(saved, settings.current?.values));
    });
    return () => {
      left = true;
      editor.off("transaction", followed);
    };
  }, [editor, opened]);

  return (
    <MoveToDialog
      path={opened.saving.target.path}
      title={title}
      open={open}
      returnFocus={editor.view.dom}
      onOpenChange={setOpen}
      onMove={(target) => {
        done.current = true;
        void moveBlock(editor, saving, target, (path) =>
          openInWorkspace({ path }, pathLink(nestParam, path)),
        );
      }}
      onClosed={() => {
        if (!done.current && !editor.isDestroyed) {
          done.current = true;
          editor.view.dispatch(pickBlocks(editor.state, null));
        }
        onClosed();
      }}
    />
  );
}
