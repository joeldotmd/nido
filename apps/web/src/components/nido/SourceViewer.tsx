import { standardKeymap } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type StateEffect } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { bundledThemes } from "@nido/ui";
import { syntaxHighlighter } from "@nido/ui/syntax";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { useAppearanceMode } from "@/appearance/appearance-mode";
import { useInPanel } from "./in-panel";
import { useCommandShortcuts } from "./keyboard-shortcuts";
import {
  QuickSearch,
  useMatchAboveKeyboard,
  usePhoneSearchSlot,
  type QuickSearchState,
} from "./QuickSearch";
import { loadSourceLanguage } from "./source-language";
import { openSearch, shownViews } from "./source-search";
import {
  SOURCE_FONT_SIZE,
  SOURCE_LINE_HEIGHT,
  SOURCE_PADDING_BOTTOM,
  SOURCE_PADDING_TOP,
} from "./source-viewer-metrics";
import type { TabPlace } from "./tab-places";
import { isMacPlatform } from "./use-show-hidden";
import { useWrapLines } from "./use-wrap-lines";

/** Save the selection for each tab and the scroll position after the first scroll. */
export type SourcePlace = {
  anchor: number;
  head: number;
  scroll: ReturnType<EditorView["scrollSnapshot"]> | null;
  /** The line an address last went to, so returning to the tab keeps the reader's place. */
  line?: number | null;
};

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--syntax-text)", fontSize: `${SOURCE_FONT_SIZE}px` },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-editor-family)",
    lineHeight: `${SOURCE_LINE_HEIGHT}px`,
  },
  // Leave room above the first line so the search row cannot hide a match.
  ".cm-content": {
    padding: `calc(${SOURCE_PADDING_TOP}px + var(--source-search-room, 0px)) 0 ${SOURCE_PADDING_BOTTOM}px`,
    // Search changes the top padding and scrolls by the same amount. The 1ms transition
    // for reduced motion delays the padding by one frame, making the text jump.
    transitionProperty: "none",
  },
  ".cm-line": { padding: "0 var(--source-text-gap)" },
  ".cm-gutters": {
    backgroundColor: "var(--canvas)",
    color: "var(--source-line-numbers)",
    borderRight: "1px solid var(--divider)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "var(--source-numbers)",
    padding: "0 var(--source-numbers-end) 0 var(--source-numbers-start)",
  },
  "& > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground":
    { background: "var(--source-selection)" },
  // The current match is also selected. Without an opaque color below them, the see-through match
  // colors would mix with the selection's.
  ".cm-searchMatch": {
    background: "linear-gradient(var(--search-match), var(--search-match)) var(--canvas)",
    borderRadius: "3px",
  },
  ".cm-searchMatch-selected": {
    background:
      "linear-gradient(var(--search-match-current), var(--search-match-current)) var(--canvas)",
  },
  // On wider screens, the search bar floats over the top right of the text.
  ".cm-panels": { backgroundColor: "transparent", color: "inherit", zIndex: "10" },
  ".cm-panels-top": {
    border: "none",
    position: "absolute",
    insetInline: "auto 1rem",
    top: "1rem",
    maxWidth: "calc(100% - 2rem)",
  },
});

/**
 * Omit this list for editing. A focusable, noneditable view keeps the phone keyboard closed
 * on tap while still allowing keyboard navigation, selection, and copying.
 */
const readOnly = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  EditorView.contentAttributes.of({ tabindex: "0", "aria-readonly": "true" }),
];

/** Use `\n` for line breaks to match CodeMirror. */
const normalized = (source: string) => source.replace(/\r\n?/g, "\n");

/** Return the smallest single replacement that turns `before` into `after`, or null if equal. */
export function changedStretch(before: string, after: string) {
  if (before === after) return null;
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < shorter - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

/**
 * Plain text search can take seconds in files of a few MB. Escape the query so a faster,
 * case-insensitive regular expression still matches it literally.
 */
const searchFor = (typed: string) =>
  new SearchQuery({ search: typed.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), regexp: true });

/** Return match offsets in the same order as CodeMirror. */
export function matchStarts(typed: string, text: string): number[] {
  if (typed === "") return [];
  const pattern = new RegExp(searchFor(typed).search, "gimu");
  return Array.from(text.matchAll(pattern), ({ index }) => index);
}

/** Option+Z can type a letter in a text field on macOS. Source itself is read-only. */
const typesText = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea"));

/**
 * Read-only text fills the parent with syntax colors from `loadSourceLanguage`. Alt+Z switches
 * between wrapping and horizontal scrolling. Ctrl/Cmd+F searches the file.
 * Use `place` to save and restore the selection and scroll position. `line`, from the address,
 * is selected and scrolled to once; leave it undefined while the address may be another file's.
 */
export function SourceViewer({
  source,
  language = "",
  place = null,
  line,
}: {
  source: string;
  language?: string;
  place?: TabPlace<SourcePlace> | null;
  line?: number | null;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<EditorView | null>(null);
  const [wrapping] = useState(() => new Compartment());
  const [coloring] = useState(() => new Compartment());
  const inPanel = useInPanel();
  const { wrap, toggle } = useWrapLines();
  const text = normalized(source);
  const colors = bundledThemes[useAppearanceMode() === "dark" ? "nido-dark" : "nido-light"].editor;

  const fieldRef = useRef<HTMLInputElement>(null);
  // CodeMirror provides the portal target only while search is open.
  const [searchRoom, setSearchRoom] = useState<HTMLElement | null>(null);
  const onPhone = usePhoneSearchSlot() !== null;
  const [query, setQuery] = useState("");
  const [starts, setStarts] = useState<readonly number[]>([]);
  const [selected, setSelected] = useState({ from: 0, to: 0 });

  const recount = useEffectEvent((shown: string) => setStarts(matchStarts(query, shown)));
  const keepScroll = useRef(() => {});
  const [keptLine] = useState(() => place?.kept()?.line ?? null);
  const shownLine = useRef(keptLine);
  const createView = useEffectEvent((parent: HTMLElement) => {
    const kept = place?.kept() ?? null;
    const at = (position: number) => Math.min(position, text.length);
    let scroll: StateEffect<unknown> | null = kept?.scroll ?? null;
    const keep = () => {
      const { anchor, head } = created.state.selection.main;
      place?.keep({
        anchor,
        head,
        scroll: scroll as SourcePlace["scroll"],
        line: shownLine.current,
      });
    };
    // Without a query, F3 and Ctrl/Cmd+G use the selection just like Ctrl/Cmd+F.
    const next = (shown: EditorView) => step(shown, findNext);
    const previous = (shown: EditorView) => step(shown, findPrevious);
    const created: EditorView = new EditorView({
      parent,
      state: EditorState.create({
        doc: text,
        selection: kept ? { anchor: at(kept.anchor), head: at(kept.head) } : undefined,
        extensions: [
          readOnly,
          EditorView.contentAttributes.of({ "aria-label": "Source viewer" }),
          lineNumbers(),
          drawSelection(),
          syntaxHighlighting(syntaxHighlighter),
          coloring.of([]),
          wrapping.of(wrap ? EditorView.lineWrapping : []),
          theme,
          search({
            top: true,
            createPanel: () => {
              const dom = document.createElement("div");
              return {
                dom,
                top: true,
                mount: () => setSearchRoom(dom),
                destroy: () => setSearchRoom(null),
              };
            },
          }),
          keymap.of([
            { key: "F3", run: next, shift: previous, preventDefault: true },
            { key: "Mod-g", run: next, shift: previous, preventDefault: true },
            { key: "Escape", run: closeSearchPanel },
            ...standardKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.docChanged) {
              const { from, to } = update.state.selection.main;
              setSelected({ from, to });
              keep();
            }
            if (update.docChanged) recount(update.state.doc.toString());
          }),
        ],
      }),
      scrollTo: kept?.scroll ?? undefined,
    });
    keepScroll.current = () => {
      scroll = created.scrollSnapshot();
      keep();
    };
    created.scrollDOM.addEventListener(
      "scroll",
      () => {
        // After the view leaves the page, a late scroll event would overwrite the saved position with 0.
        if (created.dom.isConnected) keepScroll.current();
      },
      { passive: true },
    );
    return created;
  });

  useEffect(() => {
    if (!hostRef.current) return;
    const created = createView(hostRef.current);
    setView(created);
    return () => created.destroy();
  }, []);

  /** Find the first match at or after the selection start, wrapping to the top if needed. */
  function find(shown: EditorView, typed: string) {
    const { doc, selection } = shown.state;
    const found = matchStarts(typed, doc.toString());
    setQuery(typed);
    setStarts(found);
    const start = found.find((match) => match >= selection.main.from) ?? found[0];
    const range = start === undefined ? null : EditorSelection.range(start, start + typed.length);
    shown.dispatch({
      effects: [
        setSearchQuery.of(searchFor(typed)),
        ...(range ? [EditorView.scrollIntoView(range, { y: "center" })] : []),
      ],
      ...(range ? { selection: range } : {}),
    });
  }

  /** Clear the selection but keep the cursor where the match started so search can resume there. */
  const deselect = (shown: EditorView) =>
    shown.dispatch({ selection: { anchor: shown.state.selection.main.from } });

  /** Use a single-line selection of up to 100 characters. Otherwise reuse the last query. */
  const open = useEffectEvent((shown: EditorView) => {
    // Render the row before scrolling to the match so its height counts.
    flushSync(() => openSearchPanel(shown));
    const { from, to } = shown.state.selection.main;
    const picked = to - from > 100 ? "" : shown.state.sliceDoc(from, to);
    // React must fill the field before select() runs so typing replaces the search text.
    flushSync(() => find(shown, picked !== "" && !picked.includes("\n") ? picked : query));
    // Focus during the tap so the phone can open its keyboard. An effect may run too late.
    fieldRef.current?.focus();
    fieldRef.current?.select();
  });
  const step = useEffectEvent((shown: EditorView, find: (shown: EditorView) => boolean) => {
    if (query !== "") return find(shown);
    open(shown);
    return true;
  });

  // Scroll by the change in top padding to keep the text in place as search opens and closes.
  useLayoutEffect(() => {
    // Phone search sits outside the editor and needs no padding.
    if (!view || !searchRoom || onPhone) return;
    const { scrollDOM } = view;
    const room = searchRoom.getBoundingClientRect().bottom - scrollDOM.getBoundingClientRect().top;
    const make = (space: number, by: number) => {
      // Near the end, removing the padding can lower scrollTop, so read it first.
      const { scrollTop } = scrollDOM;
      scrollDOM.style.setProperty("--source-search-room", `${space}px`);
      scrollDOM.scrollTop = scrollTop + by;
      view.requestMeasure();
    };
    make(room, room);
    return () => {
      make(0, -room);
      // Switching tabs closes search, so save the position after removing the row's padding.
      keepScroll.current();
    };
  }, [view, searchRoom, onPhone]);

  useMatchAboveKeyboard(searchRoom && view ? view.scrollDOM : null, fieldRef, () => {
    const range = view?.state.selection.main;
    if (!view || !range || range.empty) return;
    view.dispatch({ effects: EditorView.scrollIntoView(range, { y: "nearest", yMargin: 40 }) });
  });

  useEffect(() => {
    if (!view) return;
    shownViews.set(view.dom, { inPanel, open: () => open(view) });
    return () => void shownViews.delete(view.dom);
  }, [view, inPanel]);

  const current = selected.from === selected.to ? 0 : starts.indexOf(selected.from) + 1;
  const matchGone = useEffectEvent((shown: EditorView) => {
    if (current > 0 && matchStarts(query, text).length === 0) deselect(shown);
  });
  useEffect(() => {
    if (!view) return;
    const changes = changedStretch(view.state.doc.toString(), text);
    if (!changes) return;
    view.dispatch({ changes });
    matchGone(view);
  }, [view, text]);

  // After the text above is in, so the line is the new text's.
  useEffect(() => {
    if (!view || line === undefined || line === shownLine.current) return;
    shownLine.current = line;
    if (line === null) return;
    const { doc } = view.state;
    const { from, to } = doc.line(Math.min(Math.max(line, 1), doc.lines));
    const range = EditorSelection.range(from, to);
    view.dispatch({
      selection: range,
      effects: EditorView.scrollIntoView(range, { y: "center" }),
    });
  }, [view, line]);

  useEffect(() => {
    view?.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [view, wrapping, wrap]);

  useEffect(() => {
    if (!view) return;
    let current = true;
    // Leave the text plain if the language fails to load.
    loadSourceLanguage(language).then(
      (loaded) => {
        if (current) view.dispatch({ effects: coloring.reconfigure(loaded) });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [view, coloring, language]);

  // Focus the field once the search row mounts.
  useEffect(() => {
    if (searchRoom) fieldRef.current?.select();
  }, [searchRoom]);

  useCommandShortcuts({
    "source.search": () => openSearch(document.activeElement),
    "source.wrapLines": (event) => {
      if (isMacPlatform() && typesText(event.target)) return false;
      toggle?.();
    },
  });

  const quickSearch: QuickSearchState = {
    open: searchRoom !== null,
    state: query === "" ? "typing" : starts.length === 0 ? "none" : "matches",
    current,
    total: starts.length,
    query,
    fieldRef,
    onQuery: (typed) => {
      if (!view) return;
      find(view, typed);
      if (matchStarts(typed, text).length === 0) deselect(view);
    },
    step: (previous) => {
      if (view) (previous ? findPrevious : findNext)(view);
    },
    close: () => {
      if (!view) return;
      closeSearchPanel(view);
      // The editor cannot restore focus from the separate phone search field.
      view.focus();
    },
  };

  return (
    <div
      ref={hostRef}
      className="nido-source-viewer bg-canvas h-full overflow-hidden"
      style={
        {
          "--source-line-numbers": colors.lineNumber,
          "--source-selection": colors.selection,
        } as CSSProperties
      }
    >
      {searchRoom
        ? createPortal(<QuickSearch search={quickSearch} floats={false} />, searchRoom)
        : null}
    </div>
  );
}
