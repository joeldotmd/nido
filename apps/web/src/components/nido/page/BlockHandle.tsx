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
import type { IconRoleId } from "@nido/core/icon-roles";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  changeBlocks,
  deleteBlocks,
  duplicateBlocks,
  inPair,
  moveBlocks,
  type Blocks,
} from "./block-actions";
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
import { turnIntoQuote } from "./callout-kinds";
import type { WrittenAs } from "./page-edits";
import { addBlockBeside, inCallout } from "./slash-menu";
import {
  blockTypeGroups,
  HEADING_ROWS,
  type SlashBlockRow,
  type SlashRow,
} from "./slash-menu-items";
import { blockTypeOf, canTurnInto, turnInto } from "./turn-into";
import { canCopyPages, copyBlocks } from "./use-page-copy";

/** Keep the same block active while the pointer moves over its handle or menu. */
const KEEPS_HOVER = '[data-nido-block-handle], [data-nido-table-handle], [role="menu"]';

type BlockAction = {
  label: string;
  icon: IconRoleId;
  variant?: "destructive";
  /** Hide actions for other block types. Disable actions that apply but can't run here. */
  only?: string;
} & (
  | { run: (state: EditorState, blocks: Blocks) => Transaction | null }
  /** Copy to the clipboard without editing the page. */
  | { copies: true }
);

/** Menu groups in display order. */
const GROUPS: BlockAction[][] = [
  [
    {
      label: "Turn into quote",
      icon: "nido.block.quote",
      only: "callout",
      run: (state, blocks) => {
        if (inPair(state, blocks)) return null;
        const transaction = closeHistory(turnIntoQuote(state, blocks.from));
        const start = transaction.doc.resolve(blocks.from + 1);
        return transaction.setSelection(TextSelection.near(start));
      },
    },
  ],
  [
    {
      label: "Move up",
      icon: "ui.block.move-up",
      run: (state, blocks) => moveBlocks(state, blocks, "up"),
    },
    {
      label: "Move down",
      icon: "ui.block.move-down",
      run: (state, blocks) => moveBlocks(state, blocks, "down"),
    },
  ],
  [
    { label: "Copy", icon: "ui.action.copy", copies: true },
    { label: "Duplicate", icon: "ui.block.duplicate", run: duplicateBlocks },
  ],
  [{ label: "Delete", icon: "ui.block.delete", variant: "destructive", run: deleteBlocks }],
];

type Row = { action: BlockAction; offered: boolean };

/** Show type-specific actions only for a single block of that type. */
function rowsFor(state: EditorState, blocks: Blocks): Row[][] {
  const { from, to } = blocks;
  const node = state.doc.nodeAt(from);
  const kind = node !== null && from + node.nodeSize === to ? node.type.name : null;
  return GROUPS.map((group) =>
    group
      .filter(({ only }) => only === undefined || only === kind)
      .map((action) => ({
        action,
        offered: "copies" in action ? canCopyPages() : action.run(state, blocks) !== null,
      })),
  ).filter((group) => group.length > 0);
}

/** The current block type and the types available in Turn into. */
type Types = { current: SlashBlockRow; groups: SlashRow[][]; offered: boolean };

function typesFor(state: EditorState, blocks: Blocks): Types | null {
  const current = blockTypeOf(state, blocks);
  const block = state.doc.nodeAt(blocks.from);
  if (current === null || block === null) return null;
  const groups = blockTypeGroups(current, inCallout(state, blocks.from))
    .map((group) =>
      group.filter((row) => canTurnInto(block, "command" in row ? row : HEADING_ROWS[0]!)),
    )
    .filter((group) => group.length > 0);
  return { current, groups, offered: !inPair(state, blocks) };
}

/** The "Turn into" row and its types, with the current one checked. */
function TurnInto({ types, onPick }: { types: Types; onPick: (row: SlashBlockRow) => void }) {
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
 * Hover over an editable block to show its "+" and handle. Opening the menu highlights the block and tracks
 * it through external edits. Close the menu if the block disappears or can no longer be identified.
 * Hide handles on touch screens, on read-only pages, and beside unresolved edits.
 */
export function BlockHandle({
  editor,
  writtenAs = () => undefined,
}: {
  editor: Editor;
  /** Look up the original Markdown for an unchanged block. */
  writtenAs?: WrittenAs;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(false);
  /** The menu's rows, kept while it closes. */
  const [rows, setRows] = useState<Row[][]>([]);
  const [types, setTypes] = useState<Types | null>(null);
  const [onHandle, setOnHandle] = useState(false);
  /** Keep the handle beside the selected block until the menu finishes closing. */
  const busy = useRef(false);
  /** The pointer over the page or its margin, or null anywhere else. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const updateRef = useRef<() => void>(() => {});
  const container = usePortalContainer() ?? document.body;

  useEffect(() => {
    const { view } = editor;
    const update = () => {
      if (view.isDestroyed) return;
      const picked = busy.current ? pickedBlocks(editor.state) : null;
      // If the block disappears, close the menu before removing its handle.
      if (busy.current && picked === null) return setOpen(false);
      if (picked) {
        setRows(rowsFor(editor.state, picked));
        setTypes(typesFor(editor.state, picked));
      }
      const at = showsHandles(editor) ? pointer.current : null;
      const blocks = picked ?? (at && blocksBeside(view, at));
      const spot = blocks && handleSpot(view, blocks);
      if (busy.current && spot === null) return;
      const next = blocks && spot && { blocks, ...spot, doc: editor.state.doc };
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
  }, [editor]);

  if (shown === null) return null;
  const change = (next: boolean) => {
    if (next) {
      // Wait for the next frame to position the handle against the updated document.
      if (shown.doc !== editor.state.doc) return;
      busy.current = true;
      setRows(rowsFor(editor.state, shown.blocks));
      setTypes(typesFor(editor.state, shown.blocks));
      editor.view.dispatch(pickBlocks(editor.state, shown.blocks));
    } else {
      setOnHandle(false);
      editor.view.dispatch(pickBlocks(editor.state, null));
    }
    setOpen(next);
  };
  const run = (action: BlockAction) => {
    const blocks = pickedBlocks(editor.state);
    if (blocks === null) return;
    if ("copies" in action) copyBlocks(editor.state.doc, blocks, writtenAs);
    else changeBlocks(editor, action.run, blocks);
  };
  return createPortal(
    <div
      data-nido-block-handle=""
      className="fixed z-40 flex"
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
          if (opened) return;
          busy.current = false;
          updateRef.current();
        }}
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            tabIndex={-1}
            aria-label="Block actions"
            className={cn(
              "rounded-small text-muted-foreground flex items-center justify-center",
              (open || onHandle) && "bg-accent text-foreground",
            )}
            style={{ width: HANDLE_WIDTH, height: HANDLE_HEIGHT }}
            // Preserve the editor selection when the handle is pressed.
            onMouseDown={(event) => event.preventDefault()}
            onPointerEnter={() => setOnHandle(true)}
            onPointerLeave={() => setOnHandle(false)}
            onContextMenu={(event) => {
              event.preventDefault();
              change(true);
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
                if (blocks !== null) turnInto(editor, blocks, row);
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
    </div>,
    container,
  );
}
