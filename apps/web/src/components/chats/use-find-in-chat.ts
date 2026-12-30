import { rowMatches, searchChat, type ChatsHost, type ChatTimeline } from "@nido/chats/client";
import type { ChatMatch } from "@nido/chats/contract";
import type { TimelineHandle } from "@nido/chats/screens";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { roomAboveFooter } from "../nido/use-floating-footer";
import { isMacPlatform } from "../nido/use-show-hidden";
import { boxesOf, drawMarks, markRow, placeOf, type Mark } from "./match-marks";
import { shownMatches, wordsAround, type ShownRow } from "./shown-matches";

/** Page size for search results and for requests to load older rows. */
const PAGE = 200;
const TYPING_MS = 150;
/** Minimum distance to draw marks beyond the viewport. */
const BEYOND = 1_000;

type TextItem = Extract<ChatTimeline["items"][number], { kind: "message" | "reply-text" }>;
type Found = { words: string; total: number; pages: Map<number, readonly ChatMatch[]> };

const rowIn = (scroller: Element | null, rowId: string) =>
  scroller?.querySelector(`[data-row-id="${CSS.escape(rowId)}"]`) ?? null;

/**
 * The service searches the entire chat. To reach an older match, load earlier rows until
 * the matching row arrives. Draw boxes over matches in loaded rows to preserve their markup.
 * If a long code block hides a match, scroll to its row without highlighting it.
 */
export function useFindInChat({
  host,
  chatId,
  timeline,
  timelineRef,
  scrollRef,
  loadOlder,
  drawRest,
  stay,
  inPanel,
}: {
  host: ChatsHost;
  chatId: string;
  timeline: ChatTimeline | null;
  timelineRef: RefObject<TimelineHandle | null>;
  scrollRef: RefObject<HTMLElement | null>;
  loadOlder(limit?: number): Promise<boolean>;
  /** Draws the remaining loaded messages before Find scrolls to a match. */
  drawRest(): void;
  /** Stops following the newest reply, so a match keeps its place while the reply grows. */
  stay(): void;
  /** Whether the chat is in a side panel. */
  inPanel: boolean;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** The zero-size layer before the rows holds the match highlights. */
  const layerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** A fresh object triggers a search even when the same text is selected again. */
  const [picked, setPicked] = useState<object | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  /** The words around the current match, for screen readers. */
  const [around, setAround] = useState("");
  const returnTo = useRef<Element | null>(null);
  // Read the latest rows here after waiting for older messages to load.
  const items = useRef(timeline?.items ?? []);
  useLayoutEffect(() => {
    items.current = timeline?.items ?? [];
  });
  /** A new search, a move between matches, or closing Find cancels the pending request. */
  const running = useRef(new AbortController());
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = () => {
    running.current.abort();
    running.current = new AbortController();
    setFailed(false);
    return running.current.signal;
  };

  const matchAt = async (from: Found, place: number, signal: AbortSignal) => {
    const page = Math.floor(place / PAGE);
    let matches = from.pages.get(page);
    if (!matches) {
      ({ matches } = await searchChat(host, chatId, from.words, page * PAGE, signal));
      from.pages.set(page, matches);
    }
    return matches[place % PAGE] ?? null;
  };

  // Reuse each row's result until its text or the search query changes.
  const matched = useRef({ words: "", rows: new WeakMap<object, boolean>() });
  const hasMatch = (item: TextItem, words: string) => {
    if (matched.current.words !== words) matched.current = { words, rows: new WeakMap() };
    const known = matched.current.rows.get(item) ?? rowMatches(item, words).length > 0;
    matched.current.rows.set(item, known);
    return known;
  };

  // Reuse match positions until the row text, markup, or query changes.
  const placed = useRef(new WeakMap<Element, { item: object; words: string; row: ShownRow }>());
  const changes = useRef<MutationObserver | null>(null);
  /** Invalidate changed rows and report whether anything besides the marks changed. */
  const forget = useCallback((records: MutationRecord[]) => {
    const others = records.filter(({ target }) => target !== layerRef.current);
    for (const { target } of others) {
      const element = target instanceof Element ? target : target.parentElement;
      const row = element?.closest("[data-row-id]");
      if (row) placed.current.delete(row);
    }
    return others.length > 0;
  }, []);
  const placesIn = (row: Element, item: TextItem, words: string): ShownRow => {
    forget(changes.current?.takeRecords() ?? []);
    const known = placed.current.get(row);
    if (known?.item === item && known.words === words) return known.row;
    const now = shownMatches(row, item, words);
    placed.current.set(row, { item, words, row: now });
    return now;
  };
  /** Return the loaded message or reply text and its DOM row for `itemId`. */
  const loadedRow = (itemId: string) => {
    const item = items.current.find(({ id }) => id === itemId);
    const row = rowIn(scrollRef.current, itemId);
    return row && (item?.kind === "message" || item?.kind === "reply-text") ? { item, row } : null;
  };

  const paintedAt = useRef(0);
  const beyond = (scroller: Element) => Math.max(scroller.clientHeight, BEYOND);
  /** Mark the matches in and near the visible part of the chat. */
  const paint = useEffectEvent(() => {
    const layer = layerRef.current;
    const scroller = scrollRef.current;
    const now = shown.current;
    if (!layer || !scroller) return;
    const all: Mark[] = [];
    if (now) {
      const [origin, view] = [layer.getBoundingClientRect(), scroller.getBoundingClientRect()];
      const zone = { top: view.top - beyond(scroller), bottom: view.bottom + beyond(scroller) };
      const texts = new Map(items.current.map((item) => [item.id, item]));
      for (const row of scroller.querySelectorAll("[data-row-id]")) {
        const area = row.getBoundingClientRect();
        if (area.bottom < zone.top || area.top > zone.bottom) continue;
        const item = texts.get(row.getAttribute("data-row-id") ?? "");
        if (item?.kind !== "message" && item?.kind !== "reply-text") continue;
        if (!hasMatch(item, now.words)) continue;
        const found = placesIn(row, item, now.words);
        const current = now.match?.itemId === item.id ? found.spans[now.match.place] : null;
        all.push(...markRow(origin, row, found, current ?? null, zone));
      }
    }
    paintedAt.current = scroller.scrollTop;
    drawMarks(layer, all);
  });
  const shown = useRef<{ words: string; match: ChatMatch | null } | null>(null);

  /** Load the row, expand any enclosing fold, and center the match in the chat. */
  const show = async (from: Found, place: number, signal: AbortSignal) => {
    const before = current;
    setCurrent(place);
    const match = await matchAt(from, place, signal);
    if (!match || signal.aborted) return;
    const loaded = () => items.current.some(({ id }) => id === match.itemId);
    while (!loaded()) {
      const more = await loadOlder(PAGE);
      if (signal.aborted) return;
      if (more || loaded()) continue;
      // The top row of the chat explains the error.
      setCurrent(before);
      setFailed(true);
      return;
    }
    drawRest();
    const scroller = scrollRef.current;
    const rows = timelineRef.current;
    if (!scroller || !rows) return;
    // Stop following first, so a reply that grows can't pull the reader away.
    stay();
    shown.current = { words: from.words, match };
    flushSync(() => rows.showRow(match.itemId, { scroll: false }));
    const at = loadedRow(match.itemId);
    const found = at && placesIn(at.row, at.item, from.words);
    const span = found?.spans[match.place];
    setAround(
      found && span
        ? wordsAround(found.shown, span)
        : wordsAround(match.text, { from: match.start, to: match.start + match.length }),
    );
    const box = at && found && span ? boxesOf(at.row, found, span, { reveal: true })[0] : null;
    if (box) {
      const view = scroller.getBoundingClientRect();
      scroller.scrollTop += (box.top + box.bottom) / 2 - (view.top + roomAboveFooter(scroller) / 2);
    } else rows.showRow(match.itemId);
    stay();
    paint();
  };

  /**
   * Start at the current match or the top of the viewport. Use the last match if none
   * occur at or after that point.
   */
  const nearest = async (from: Found, signal: AbortSignal) => {
    const order = new Map(items.current.map(({ id }, place) => [id, place]));
    const edge = scrollRef.current?.getBoundingClientRect().top ?? 0;
    const now = shown.current;
    const topRow = [...(scrollRef.current?.querySelectorAll("[data-row-id]") ?? [])].find(
      (row) => row.getBoundingClientRect().bottom > edge,
    );
    const rowId = now?.match?.itemId ?? topRow?.getAttribute("data-row-id") ?? "";
    const first = order.get(rowId) ?? 0;
    // The first row can start far above the visible part, so look inside it.
    const at = loadedRow(rowId);
    let firstPlace = 0;
    if (at) {
      const before = now?.match ? placesIn(at.row, at.item, now.words) : null;
      const start = now?.match ? before?.spans[now.match.place]?.from : undefined;
      const found = placesIn(at.row, at.item, from.words);
      const place = found.spans.findIndex(
        (span) =>
          span !== null &&
          (start === undefined
            ? (placeOf(found, span)?.bottom ?? -Infinity) > edge
            : span.from >= start),
      );
      firstPlace = place === -1 ? Infinity : place;
    }
    // Matches arrive oldest first, so binary search can skip whole pages.
    let [low, high] = [0, from.total];
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      const match = await matchAt(from, middle, signal);
      const row = (match && order.get(match.itemId)) ?? -1;
      if (row > first || (row === first && (match?.place ?? 0) >= firstPlace)) high = middle;
      else low = middle + 1;
    }
    return Math.min(low, from.total - 1);
  };

  const search = async (words: string) => {
    const signal = start();
    if (words.trim() === "") {
      setFound(null);
      setCurrent(null);
      shown.current = null;
      paint();
      return;
    }
    try {
      const { total, matches } = await searchChat(host, chatId, words, 0, signal);
      if (signal.aborted) return;
      const answer: Found = { words, total, pages: new Map([[0, matches]]) };
      const place = total === 0 ? null : await nearest(answer, signal);
      if (signal.aborted) return;
      setFound(answer);
      setCurrent(place);
      shown.current = { words, match: null };
      paint();
      if (place !== null) await show(answer, place, signal);
    } catch {
      // Enter retries a failed search.
      if (signal.aborted) return;
      setFailed(true);
      setFound(null);
      shown.current = null;
      paint();
    }
  };

  const onQuery = (words: string) => {
    setQuery(words);
    clearTimeout(typing.current);
    typing.current = setTimeout(() => void search(words), TYPING_MS);
  };

  /** Try again repeats the last search direction. */
  const steppedBack = useRef(false);
  const step = (previous: boolean) => {
    steppedBack.current = previous;
    if (found === null || found.words !== query) {
      clearTimeout(typing.current);
      void search(query);
      return;
    }
    const { total } = found;
    if (total === 0) return;
    const next =
      current === null
        ? previous
          ? total - 1
          : 0
        : (current + (previous ? -1 : 1) + total) % total;
    const signal = start();
    show(found, next, signal).catch(() => {
      if (signal.aborted) return;
      setCurrent(current);
      setFailed(true);
    });
  };

  /** Use the chat selection when Find opens if it fits on one line and is at most 100 characters. */
  const openBar = useCallback(() => {
    const selection = document.getSelection();
    const scroller = scrollRef.current;
    const inChat = selection?.anchorNode && scroller?.contains(selection.anchorNode);
    const text = inChat ? selection.toString() : "";
    const words = text.length <= 100 && !text.includes("\n") ? text.trim() : "";
    returnTo.current ??= document.activeElement;
    // Focus the field during the tap so the phone opens its keyboard.
    flushSync(() => {
      setOpen(true);
      if (words === "") return;
      setQuery(words);
      setPicked({});
    });
    fieldRef.current?.focus();
    fieldRef.current?.select();
  }, [scrollRef]);

  const close = () => {
    start();
    clearTimeout(typing.current);
    // Restore the phone title row and message box before moving focus back.
    flushSync(() => {
      setOpen(false);
      setFound(null);
      setCurrent(null);
    });
    shown.current = null;
    const back = returnTo.current;
    returnTo.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  };

  // Include new rows when Find opens and search selected text when requested.
  const searchOnOpen = useEffectEvent(() => {
    if (query !== "") void search(query);
  });
  useEffect(() => {
    if (open) searchOnOpen();
  }, [open, picked]);
  useEffect(() => {
    if (!open) return;
    const scroller = scrollRef.current;
    const layer = layerRef.current;
    if (!scroller || !layer) return;
    // Redraw at most once per frame when rows appear or resize, code scrolls sideways,
    // or the chat scrolls beyond the marked area.
    let frame: number | null = null;
    const again = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        paint();
      });
    };
    const mutations = new MutationObserver((records) => {
      if (forget(records)) again();
    });
    mutations.observe(scroller, { childList: true, characterData: true, subtree: true });
    changes.current = mutations;
    const sizes = new ResizeObserver(again);
    for (const content of scroller.children) sizes.observe(content);
    const onScroll = ({ target }: Event) => {
      const moved = Math.abs(scroller.scrollTop - paintedAt.current);
      if (target !== scroller || moved > beyond(scroller) / 2) again();
    };
    scroller.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      mutations.disconnect();
      changes.current = null;
      placed.current = new WeakMap();
      sizes.disconnect();
      scroller.removeEventListener("scroll", onScroll, { capture: true });
      layer.replaceChildren();
    };
  }, [open, scrollRef, forget]);
  useEffect(
    () => () => {
      running.current.abort();
      clearTimeout(typing.current);
    },
    [],
  );

  // New messages and completed replies can add matches after the last count.
  const recount = useEffectEvent(async () => {
    if (found === null) return;
    const { words } = found;
    try {
      const { total } = await searchChat(host, chatId, words, 0, running.current.signal);
      setFound((now) =>
        now?.words === words && now.total !== total
          ? // Only the last page could have fewer than PAGE matches.
            {
              ...now,
              total,
              pages: new Map([...now.pages].filter(([, { length }]) => length === PAGE)),
            }
          : now,
      );
    } catch {
      // Keep the previous count if the refresh fails.
    }
  });
  const lastTurn = timeline?.turns.at(-1);
  const progress = `${timeline?.items.at(-1)?.id ?? ""} ${lastTurn?.endedAt ?? ""}`;
  useEffect(() => {
    if (open) void recount();
  }, [open, progress]);

  // Leave room for the bar above the first row and adjust the scroll to keep the text still.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const bar = barRef.current;
    if (!open || !scroller || !bar) return;
    const room = bar.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top;
    // With reduced motion, the 1ms transition delays the padding change by one frame.
    // The text jumps if the chat scrolls before the padding changes.
    scroller.style.transitionProperty = "none";
    scroller.style.paddingTop = `${room}px`;
    scroller.scrollTop += room;
    return () => {
      // Near the end of the chat, the browser can lower scrollTop when the padding shrinks.
      // Use the original scrollTop so we don't subtract the bar's height twice.
      const { scrollTop } = scroller;
      scroller.style.paddingTop = "";
      scroller.scrollTop = scrollTop - room;
      scroller.style.transitionProperty = "";
    };
  }, [open, scrollRef]);

  // Handle the code view's F3 and Ctrl/Cmd+G shortcuts anywhere in the chat.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const scroller = scrollRef.current;
    const page = scroller?.closest("[data-workspace-page]") ?? scroller?.parentElement;
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    // The main panel handles shortcuts when the document body has focus.
    if (target === document.body ? inPanel : !page?.contains(target)) return;
    const [primary, other] = isMacPlatform()
      ? [event.metaKey, event.ctrlKey]
      : [event.ctrlKey, event.metaKey];
    const again = event.code === "KeyG" && primary && !other && !event.altKey;
    if (event.key !== "F3" && !again) return;
    event.preventDefault();
    if (open && query !== "") step(event.shiftKey);
    else openBar();
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const total = found?.total ?? 0;
  const state: "typing" | "matches" | "none" | "failed" =
    query === ""
      ? "typing"
      : failed
        ? "failed"
        : found === null
          ? "typing"
          : total === 0
            ? "none"
            : "matches";
  return {
    open,
    openBar,
    close,
    query,
    onQuery,
    step,
    /** The search state determines which controls or message to show. */
    state,
    count: state === "matches" ? `${current === null ? 0 : current + 1} of ${total}` : "",
    retry: () => step(steppedBack.current),
    around: found !== null && !failed ? around : "",
    canFind: total > 0,
    fieldRef,
    barRef,
    layerRef,
  };
}
