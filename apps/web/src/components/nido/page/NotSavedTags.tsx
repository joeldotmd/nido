import type { Editor } from "@tiptap/react";
import { useLayoutEffect, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nido/ui";
import { pairsOf, type Side } from "./kept-pairs";
import { notSavedBlocks } from "./not-saved-marks";
import { MY_EDIT, OTHER_EDIT, refusalLine, refusalTag } from "./save-sentences";
import type { RefusedBlock } from "./page-save";

/** A refused block's tag says why, a kept pair's which side it is. */
type Says = { reason: RefusedBlock["reason"] } | { side: Side };
type Tag = Says & { position: number; top: number; right: number };

/** Each marked block, refused or of a kept pair, with what its tag says, in the Page's order. */
function markedIn(editor: Editor): (Says & { position: number })[] {
  const tagged = (side: Side) => (position: number) => ({ position, side });
  const pairs = pairsOf(editor.state).flatMap(({ theirs, mine }) => [
    ...theirs.map(tagged("theirs")),
    ...mine.map(tagged("mine")),
  ]);
  return [...notSavedBlocks(editor.state), ...pairs].sort((a, b) => a.position - b.position);
}

/**
 * Where each tag goes, measured from `frame`'s top right: over its block's top right corner, or on
 * a table row's top border at its end.
 */
function tagsIn(editor: Editor, frame: HTMLElement): Tag[] {
  const marked = markedIn(editor);
  // Typing in a Page with no marks doesn't ask the browser for its layout.
  if (marked.length === 0) return [];
  const box = frame.getBoundingClientRect();
  return marked.flatMap((says) => {
    const { position } = says;
    const block = editor.view.nodeDOM(position);
    if (!(block instanceof HTMLElement)) return [];
    const rect = block.getBoundingClientRect();
    if (block.tagName === "TR") {
      // A wide table scrolls sideways in its own box, so a row's tag sits at the end of the part in
      // view and stays in view.
      const shown = block.closest("table")?.getBoundingClientRect().right ?? rect.right;
      const end = Math.min(rect.right, shown);
      return [{ ...says, top: rect.top - box.top - 8, right: box.right - end + 8 }];
    }
    // A list item's band reaches higher, so its tag does too.
    const above = block.tagName === "LI" ? 17 : 14;
    return [{ ...says, top: rect.top - box.top - above, right: box.right - rect.right - 4 }];
  });
}

const sameTags = (a: Tag[], b: Tag[]) =>
  a.length === b.length &&
  a.every(
    (tag, index) =>
      tag.position === b[index]!.position &&
      saying(tag) === saying(b[index]!) &&
      tag.top === b[index]!.top &&
      tag.right === b[index]!.right,
  );

const saying = (says: Says) => ("side" in says ? says.side : says.reason);

/** A kept pair's tag: "My edit" or "Other edit", a label in its side's colors. */
function KeptTag({ tag, side }: { tag: Tag; side: Side }) {
  return (
    <span
      className={`nido-not-saved-tag nido-kept-tag-${side}`}
      style={{ top: tag.top, right: tag.right }}
    >
      {side === "mine" ? MY_EDIT : OTHER_EDIT}
    </span>
  );
}

function NotSavedTag({ tag, reason }: { tag: Tag; reason: RefusedBlock["reason"] }) {
  const [open, setOpen] = useState(false);
  // A touch screen says the pointer left right after a tap. A tag opened by a press ignores that
  // and closes on a press elsewhere, Escape or a scroll.
  const pressed = useRef(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next, reason) => {
        if (!next && pressed.current && reason === "trigger-hover") return;
        if (!next) pressed.current = false;
        setOpen(next);
      }}
    >
      <TooltipTrigger asChild closeOnClick={false}>
        <button
          type="button"
          className="nido-not-saved-tag"
          style={{ top: tag.top, right: tag.right }}
          // A tap shows the details too, as hovering and keyboard focus do.
          onClick={() => {
            pressed.current = true;
            setOpen(true);
          }}
        >
          {refusalTag(reason)}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="end" sideOffset={7} className="max-w-64">
        {refusalLine(reason)}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A block Core refused (`not-saved-marks.ts`) gets a button, "Conflict" or "Not saved", whose
 * tooltip gives the toast's sentence on hover, keyboard focus or a tap. A kept pair's blocks
 * (`kept-pairs.ts`) get plain labels. The layer has no height and comes right after the editor, so
 * the tags follow the Page in tab order.
 */
export function NotSavedTags({ editor }: { editor: Editor }) {
  const [tags, setTags] = useState<Tag[]>([]);
  const latest = useRef(tags);
  const frame = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    let frames = 0;
    const resized = new ResizeObserver(() => place());
    const place = () => {
      const element = frame.current;
      if (!element || editor.isDestroyed) return;
      const next = tagsIn(editor, element);
      // A marked block that changes size, as a block drawn again after a save's answer can,
      // moves its tag too.
      for (const { position } of next) {
        const block = editor.view.nodeDOM(position);
        if (block instanceof HTMLElement) resized.observe(block);
      }
      if (sameTags(latest.current, next)) return;
      latest.current = next;
      setTags(next);
    };
    // Placed as the transaction lands, and again two frames later, once the blocks it drew
    // again are laid out.
    const placed = () => {
      place();
      cancelAnimationFrame(frames);
      frames = requestAnimationFrame(() => {
        frames = requestAnimationFrame(place);
      });
    };
    place();
    editor.on("transaction", placed);
    // Its border box: room added at the Page's end or start is padding, not content.
    resized.observe(editor.view.dom, { box: "border-box" });
    if (frame.current) resized.observe(frame.current);
    return () => {
      editor.off("transaction", placed);
      cancelAnimationFrame(frames);
      resized.disconnect();
    };
  }, [editor]);

  return (
    <div ref={frame} className="relative h-0">
      {/* Keyed by order, so typing above a block doesn't close its open tooltip. */}
      {tags.map((tag, index) =>
        "side" in tag ? (
          <KeptTag key={index} tag={tag} side={tag.side} />
        ) : (
          <NotSavedTag key={index} tag={tag} reason={tag.reason} />
        ),
      )}
    </div>
  );
}
