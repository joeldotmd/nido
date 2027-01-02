import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  UiIcon,
  usePortalContainer,
} from "@nido/ui";
import type { EditorState } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Blocks } from "./block-actions";
import { COPY_ROOM, LINE, useBlockDrag, type BlockDrag } from "./block-drag";
import {
  blocksBeside,
  HANDLE_HEIGHT,
  HANDLE_WIDTH,
  handleSpot,
  pickBlocks,
  pickedBlocks,
  showsHandles,
} from "./block-handle";
import { AddBlock } from "./AddBlock";
import {
  blockRows,
  blockTypes,
  runBlockAction,
  type BlockAction,
  type BlockRow,
  type BlockTypes,
} from "./block-menu-rows";
import type { WrittenAs } from "./page-edits";
import { addBlockBeside } from "./slash-menu";
import { HEADING_ROWS, type SlashBlockRow } from "./slash-menu-items";
import { turnInto } from "./turn-into";

/** Keep the same block active while the pointer moves over its handle or menu. */
const KEEPS_HOVER = '[data-nido-block-handle], [data-nido-table-handle], [role="menu"]';

/** The "Turn into" row and its types, with the current one checked. */
function TurnInto({ types, onPick }: { types: BlockTypes; onPick: (row: SlashBlockRow) => void }) {
  const option = (row: SlashBlockRow) => (
    <DropdownMenuRadioItem
      key={row.id}
      value={row.id}
      indicator="check"
      onSelect={() => onPick(row)}
    >
      <UiIcon icon={row.icon} className="text-muted-foreground" />
      {row.name}
    </DropdownMenuRadioItem>
  );
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={!types.offered}>
        <UiIcon icon="ui.block.turn-into" />
        Turn into
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-48">
        <DropdownMenuRadioGroup value={types.current.id}>
          {types.groups.map((group, index) => (
            <Fragment key={group[0]!.id}>
              {index > 0 ? <DropdownMenuSeparator /> : null}
              {group.map((row) =>
                "command" in row ? (
                  option(row)
                ) : (
                  <DropdownMenuSub key={row.id}>
                    <DropdownMenuSubTrigger>
                      <UiIcon icon={row.icon} />
                      {row.name}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuRadioGroup value={types.current.id}>
                        {HEADING_ROWS.map(option)}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ),
              )}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The target blocks, handle position, and document used to calculate both. */
type Shown = {
  blocks: Blocks;
  left: number;
  top: number;
  adds: boolean;
  doc: EditorState["doc"];
};

const same = (one: Shown | null, other: Shown | null) =>
  one?.blocks.from === other?.blocks.from &&
  one?.blocks.to === other?.blocks.to &&
  one?.left === other?.left &&
  one?.top === other?.top &&
  one?.adds === other?.adds &&
  one?.doc === other?.doc;

/**
 * The dragged block as it looks in the page, on the page's color so nothing shows through, and the
 * line where it goes above that.
 */
function Dragged({ drag }: { drag: BlockDrag }) {
  const { copy, color, left, top, width, line } = drag;
  const show = useCallback((box: HTMLElement | null) => box?.replaceChildren(copy), [copy]);
  return (
    <>
      <div
        ref={show}
        data-nido-dragged-copy=""
        inert
        className="nido-markdown pointer-events-none fixed z-40"
        style={{
          left: left - COPY_ROOM.x,
          top: top - COPY_ROOM.y,
          width: width + 2 * COPY_ROOM.x,
          padding: `${COPY_ROOM.y}px ${COPY_ROOM.x}px`,
          backgroundColor: color,
        }}
      />
      {line && (
        <div
          data-nido-drop-line=""
          className="bg-primary rounded-small pointer-events-none fixed z-50"
          style={{ left: line.left, top: line.top - LINE / 2, width: line.width, height: LINE }}
        />
      )}
    </>
  );
}

/**
 * Hover over an editable block to show its "+" and handle. A click on the handle opens the menu, and
 * dragging it moves one of the page's own blocks. Opening the menu highlights the block and tracks
 * it through external edits. Close the menu if the block disappears or can no longer be identified.
 * Hide handles on touch screens, on read-only pages, and beside unresolved edits.
 */
export function BlockHandle({
  editor,
  writtenAs = () => undefined,
  onMoveTo,
}: {
  editor: Editor;
  /** Look up the original Markdown for an unchanged block. */
  writtenAs?: WrittenAs;
  /** Open the Move to window. Omit this callback to hide Move to… */
  onMoveTo?: (blocks: Blocks) => void;
}) {
  const canMoveTo = onMoveTo !== undefined;
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  /** The menu's rows, kept while it closes. */
  const [rows, setRows] = useState<BlockRow[][]>([]);
  const [types, setTypes] = useState<BlockTypes | null>(null);
  const [onHandle, setOnHandle] = useState(false);
  /** Keep the handle for the same block until the menu finishes closing, or the drag ends. */
  const busy = useRef<"menu" | "drag" | null>(null);
  /** The pointer over the page or its margin, or null anywhere else. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const updateRef = useRef<() => void>(() => {});
  const container = usePortalContainer() ?? document.body;
  /** What `shown` is now, for a press that becomes a drag. */
  const latest = useRef<Shown | null>(null);
  const { drag, press, wasDrag } = useBlockDrag(
    editor,
    useMemo(
      () => ({
        handled: () => latest.current,
        onStart() {
          busy.current = "drag";
        },
        onEnd(at) {
          busy.current = null;
          setOnHandle(false);
          pointer.current = at;
          updateRef.current();
        },
      }),
      [],
    ),
  );
  /** Whether the menu was open when the handle was pressed. */
  const wasOpen = useRef(false);

  useEffect(() => {
    const { view } = editor;
    const update = () => {
      if (view.isDestroyed || busy.current === "drag") return;
      const picked = busy.current ? pickedBlocks(editor.state) : null;
      // If the block disappears, close the menu before removing its handle.
      if (busy.current && picked === null) return setOpen(false);
      if (picked) {
        setRows(blockRows(editor.state, picked, { canMoveTo }));
        setTypes(blockTypes(editor.state, picked));
      }
      const at = showsHandles(editor) ? pointer.current : null;
      const blocks = picked ?? (at && blocksBeside(view, at));
      const spot = blocks && handleSpot(view, blocks);
      if (busy.current && spot === null) return;
      const next = blocks && spot && { blocks, ...spot, doc: editor.state.doc };
      latest.current = next;
      setShown((now) => (same(now, next) ? now : next));
    };
    let frame = 0;
    let edited = false;
    const updateSoon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
        if (!edited) return;
        edited = false;
        updateSoon();
      });
    };
    // For one frame, blocks an edit replaced can have a placeholder's height (`content-visibility`),
    // so the handle is placed again in the next.
    const updateAfterEdit = () => {
      edited = true;
      updateSoon();
    };
    const onMove = ({ target, pointerType, clientX: x, clientY: y }: PointerEvent) => {
      if (busy.current || !(target instanceof Element) || target.closest(KEEPS_HOVER)) return;
      // The margin belongs to an element around the page.
      const near = view.dom.contains(target) || target.contains(view.dom);
      const next = pointerType === "mouse" && near ? { x, y } : null;
      if (next === null && pointer.current === null) return;
      pointer.current = next;
      updateSoon();
    };
    updateRef.current = update;
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("scroll", updateSoon, { capture: true, passive: true });
    window.addEventListener("resize", updateSoon);
    editor.on("transaction", updateAfterEdit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("scroll", updateSoon, { capture: true });
      window.removeEventListener("resize", updateSoon);
      editor.off("transaction", updateAfterEdit);
    };
  }, [editor, canMoveTo]);

  if (shown === null) return null;
  const change = (next: boolean) => {
    if (next) {
      // Wait for the next frame to position the handle against the updated document.
      if (shown.doc !== editor.state.doc) return;
      busy.current = "menu";
      setRows(blockRows(editor.state, shown.blocks, { canMoveTo }));
      setTypes(blockTypes(editor.state, shown.blocks));
      editor.view.dispatch(pickBlocks(editor.state, shown.blocks));
    } else {
      setOnHandle(false);
      editor.view.dispatch(pickBlocks(editor.state, null));
    }
    setOpen(next);
  };
  const run = (action: BlockAction) => {
    const blocks = pickedBlocks(editor.state);
    if (blocks !== null) runBlockAction(editor, action, blocks, writtenAs, onMoveTo);
  };
  const handle = (
    <div
      data-nido-block-handle=""
      // Dragging hides it, but it still holds the pointer.
      className={cn("fixed z-40 flex", drag && "opacity-0")}
      style={{ left: shown.left, top: shown.top }}
    >
      {shown.adds && (
        <AddBlock
          onAdd={(above) => {
            // As for the menu, wait until the "+" is placed against the updated document.
            if (shown.doc === editor.state.doc) addBlockBeside(editor, shown.blocks, above);
          }}
        />
      )}
      <DropdownMenu
        open={open}
        onOpenChange={change}
        onOpenChangeComplete={(opened) => {
          // A drag can start while the menu is still closing.
          if (opened || busy.current !== "menu") return;
          busy.current = null;
          updateRef.current();
        }}
      >
        <DropdownMenuTrigger
          asChild
          onPointerDown={(event) => {
            wasOpen.current = open;
            if (!open) press(event);
          }}
          onMouseDown={(event) => {
            // Preserve the editor selection when the handle is pressed.
            event.preventDefault();
            // The click opens the menu, not the press, which can become a drag.
            if (!open) event.preventBaseUIHandler();
          }}
          onClick={(event) => {
            // A click without a press, as a screen reader's, opens it already.
            if (event.detail > 0 && !wasOpen.current && !wasDrag.current) change(true);
          }}
        >
          <button
            type="button"
            tabIndex={-1}
            aria-label="Block actions"
            className={cn(
              "rounded-small text-muted-foreground flex items-center justify-center",
              (open || onHandle) && "bg-accent text-foreground",
              drag && "cursor-grabbing",
            )}
            style={{ width: HANDLE_WIDTH, height: HANDLE_HEIGHT }}
            onPointerEnter={() => setOnHandle(true)}
            onPointerLeave={() => setOnHandle(false)}
            onContextMenu={(event) => {
              event.preventDefault();
              if (!drag) change(true);
            }}
          >
            <UiIcon icon="ui.block.handle" size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label="Block actions"
          side="bottom"
          align="start"
          className="min-w-52"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Focus stays in the submenu after a choice. Return it to the editor.
            const focused = document.activeElement;
            if (focused === document.body || focused?.closest('[role="menu"]')) editor.view.focus();
          }}
        >
          {types && (
            <TurnInto
              types={types}
              onPick={(row) => {
                const blocks = pickedBlocks(editor.state);
                if (blocks !== null) turnInto(editor, blocks, row, writtenAs);
              }}
            />
          )}
          {rows.map((group, index) => (
            <Fragment key={group[0]!.action.label}>
              {index > 0 || types ? <DropdownMenuSeparator /> : null}
              {group.map(({ action, offered }) => (
                <DropdownMenuItem
                  key={action.label}
                  variant={action.variant ?? "default"}
                  disabled={!offered}
                  onSelect={() => run(action)}
                >
                  <UiIcon icon={action.icon} />
                  {action.label}
                </DropdownMenuItem>
              ))}
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
  return createPortal(
    <>
      {handle}
      {drag && <Dragged drag={drag} />}
    </>,
    container,
  );
}
