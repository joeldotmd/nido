import { useMenuSurface } from "@nido/ui";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { clampScale, zoomPercent, type FitMode } from "./zoom-math";

/** A preset in the zoom field's list: a fit mode, or a zoom in percent. */
export type ZoomPreset = { label: string; fit: FitMode } | { label: string; percent: number };

export const ZOOM_PRESETS: readonly ZoomPreset[] = [
  { label: "Fit", fit: "fit" },
  { label: "Fit width", fit: "fit-width" },
  { label: "50%", percent: 50 },
  { label: "100%", percent: 100 },
  { label: "200%", percent: 200 },
  { label: "400%", percent: 400 },
];

/** The scale a typed zoom asks for, as "150", "150%" or "150 %", within the zoom range; else null. */
function typedScale(text: string): number | null {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*%?$/);
  return match ? clampScale(Number(match[1]) / 100) : null;
}

/**
 * The area floating controls sit in, or null when `field` is in a docked bar. A docked bar isn't
 * positioned, so it's never the field's offset parent.
 */
function floatingArea(field: HTMLElement | null): Element | null {
  const bar = field?.offsetParent;
  return bar instanceof HTMLElement && bar.matches("[data-preview-controls]")
    ? bar.offsetParent
    : null;
}

/**
 * The zoom in percent, which can be typed over, with a list of presets. ↓ and ↑ open the list and
 * move through it. Enter applies the highlighted preset, else the typed zoom. Escape closes the
 * list first, then puts the zoom back, and leaving the field drops what was typed.
 */
export function ZoomField({
  scale,
  presets = ZOOM_PRESETS,
  listAbove,
  onZoom,
  onFit,
  onOpenChange,
}: {
  scale: number;
  presets?: readonly ZoomPreset[];
  listAbove: boolean;
  onZoom(scale: number): void;
  onFit(mode: FitMode): void;
  onOpenChange(open: boolean): void;
}) {
  const listId = useId();
  const surface = useMenuSurface();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpenState] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [area, setArea] = useState<Element | null>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = `${zoomPercent(scale)}%`;

  // Outside the bar, the list doesn't follow the field by itself, and the bar can resize while it's
  // open.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    const list = listRef.current;
    if (!open || !area || !field || !list) return;
    const place = () => {
      const from = area.getBoundingClientRect();
      const at = field.getBoundingClientRect();
      list.style.left = `${at.left + at.width / 2 - from.left - area.clientLeft}px`;
      const top = at.top - from.top - area.clientTop;
      list.style.bottom = listAbove ? `${area.clientHeight - top}px` : "";
      list.style.top = listAbove ? "" : `${top + at.height}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(area);
    if (field.offsetParent) observer.observe(field.offsetParent);
    return () => observer.disconnect();
  }, [open, area, listAbove]);

  function setOpen(next: boolean) {
    setArea(next ? floatingArea(fieldRef.current) : null);
    setOpenState(next);
    if (!next) setActive(null);
    onOpenChange(next);
  }

  function apply(preset: ZoomPreset) {
    if ("fit" in preset) onFit(preset.fit);
    else onZoom(preset.percent / 100);
    setDraft(null);
    setOpen(false);
  }

  function commit() {
    if (active !== null) {
      const preset = presets[active];
      if (preset) apply(preset);
      return;
    }
    const next = draft === null ? null : typedScale(draft);
    if (next !== null) onZoom(next);
    setDraft(null);
    setOpen(false);
  }

  function move(step: 1 | -1) {
    if (!open) setOpen(true);
    const last = presets.length - 1;
    setActive((current) => {
      if (current === null) return step === 1 ? 0 : last;
      return Math.min(last, Math.max(0, current + step));
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(-1);
        break;
      case "Enter":
        event.preventDefault();
        commit();
        break;
      case "Escape":
        // Escape stays with the field, so it doesn't also leave the viewer.
        if (open || draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          if (open) setOpen(false);
          else setDraft(null);
        }
        break;
    }
  }

  const list = (
    <ul
      {...surface}
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label="Zoom presets"
      hidden={!open}
      className={cn(
        "rounded-surface absolute left-1/2 z-10 min-w-28 -translate-x-1/2 border-(length:--menu-border-width) border-(--menu-edge) p-(--viewer-list-padding) shadow-(--menu-shadow)",
        listAbove ? "bottom-full mb-(--viewer-list-offset)" : "top-full mt-(--viewer-list-offset)",
        surface.className,
      )}
    >
      {presets.map((preset, index) => (
        <li
          key={preset.label}
          id={`${listId}-${index}`}
          role="option"
          aria-selected={active === index}
          // The field keeps focus, so the list stays open until a preset is picked.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => apply(preset)}
          onPointerEnter={() => setActive(index)}
          className="rounded-control aria-selected:bg-accent aria-selected:text-accent-foreground cursor-default px-(--viewer-option-padding-x) py-(--viewer-option-padding-y) text-sm"
        >
          {preset.label}
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={fieldRef} className="relative">
      <input
        role="combobox"
        aria-label="Zoom level"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="none"
        aria-activedescendant={active === null ? undefined : `${listId}-${active}`}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        value={draft ?? shown}
        onChange={(event) => {
          // A typed percent wins over a highlighted preset.
          setDraft(event.target.value);
          setActive(null);
        }}
        onClick={(event) => {
          // The number alone, so typing replaces it and the % stays.
          event.currentTarget.setSelectionRange(0, (draft ?? shown).replace(/\s*%$/, "").length);
          if (!open) setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setDraft(null);
          if (open) setOpen(false);
        }}
        className="rounded-control hover:bg-accent h-(--control-size) w-16 border-(length:--control-border-width) border-transparent bg-transparent text-center text-sm tabular-nums outline-none focus-visible:border-(--field-edge-active)"
      />
      {/* Glass can't blur the page from inside another glass surface, so over a file the list opens
          beside the bar, not in it. */}
      {area ? createPortal(list, area) : list}
    </div>
  );
}
