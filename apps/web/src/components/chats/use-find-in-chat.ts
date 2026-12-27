import { searchChat, textMatches, type ChatsHost, type ChatTimeline } from "@nido/chats/client";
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
import { markRow } from "./match-marks";
import { shownMatches } from "./shown-matches";

/** Page size for search results and for requests to load older rows. */
const PAGE = 200;
const TYPING_MS = 150;

type Found = { words: string; total: number; pages: Map<number, readonly ChatMatch[]> };

const rowIn = (scroller: Element | null, rowId: string) =>
  scroller?.querySelector(`[data-row-id="${CSS.escape(rowId)}"]`) ?? null;

/**
 * The service searches the entire chat. To reach an older match, load earlier rows until
 * the matching row arrives. Draw boxes over matches in loaded rows to preserve their markup.
 * For a match in a link address, mark the link text. If the match has no visible text,
 * as in the hidden part of a long code block, scroll to the row without drawing a mark.
 */
export function useFindInChat({
  host,
  chatId,
  timeline,
  timelineRef,
  scrollRef,
  loadOlder,
}: {
  host: ChatsHost;
  chatId: string;
  timeline: ChatTimeline | null;
  timelineRef: RefObject<TimelineHandle | null>;
  scrollRef: RefObject<HTMLElement | null>;
  loadOlder(limit?: number): Promise<boolean>;
}) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  /** The zero-size layer before the rows holds the match highlights. */
  const layerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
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
  const hasMatch = (item: { text: string }, words: string) => {
    if (matched.current.words !== words) matched.current = { words, rows: new WeakMap() };
    const known = matched.current.rows.get(item) ?? textMatches(item.text, words).length > 0;
    matched.current.rows.set(item, known);
    return known;
  };

  /** Highlight matches in loaded rows and return the box around the current match. */
  const paint = useEffectEvent((reveal: boolean) => {
    const layer = layerRef.current;
    const now = shown.current;
    if (!layer) return null;
    const all: HTMLElement[] = [];
    let at = null;
    for (const item of now ? items.current : []) {
      if (item.kind !== "message" && item.kind !== "reply-text") continue;
      if (!now || !hasMatch(item, now.words)) continue;
      const row = rowIn(scrollRef.current, item.id);
      if (!row) continue;
      const found = shownMatches(row, item.text, now.words);
      const current = now.match?.itemId === item.id ? found.spans[now.match.place] : null;
      const { marks, currentBox } = markRow(layer, row, found, current ?? null, reveal);
      at ??= currentBox;
      all.push(...marks);
    }
    layer.replaceChildren(...all);
    return at;
  });
  const shown = useRef<{ words: string; match: ChatMatch | null } | null>(null);

  /** Load the row, expand any enclosing fold, and center the match in the chat. */
  const show = async (from: Found, place: number, signal: AbortSignal) => {
    setCurrent(place);
    const match = await matchAt(from, place, signal);
    if (!match || signal.aborted) return;
    const loaded = () => items.current.some(({ id }) => id === match.itemId);
    while (!loaded()) {
      const more = await loadOlder(PAGE);
      if (signal.aborted) return;
      if (!more && !loaded()) return;
    }
    const scroller = scrollRef.current;
    const rows = timelineRef.current;
    if (!scroller || !rows) return;
    // Treat navigation like a keypress so new replies won't pull the reader away.
    scroller.dispatchEvent(new Event("keydown"));
    shown.current = { words: from.words, match };
    flushSync(() => rows.showRow(match.itemId, { scroll: false }));
    const box = paint(true);
    if (!box) return rows.showRow(match.itemId);
    const view = scroller.getBoundingClientRect();
    scroller.scrollTop += (box.top + box.bottom) / 2 - (view.top + view.height / 2);
  };

  /** Find the first match at or below the current row or viewport top. Fall back to the last. */
  const nearest = async (from: Found, signal: AbortSignal) => {
    const last = from.total - 1;
    const order = new Map(items.current.map(({ id }, place) => [id, place]));
    const scroller = scrollRef.current;
    const edge = scroller?.getBoundingClientRect().top ?? 0;
    const topRow = [...(scroller?.querySelectorAll("[data-row-id]") ?? [])].find(
      (row) => row.getBoundingClientRect().bottom > edge,
    );
    const rowId = shown.current?.match?.itemId ?? topRow?.getAttribute("data-row-id");
    const first = order.get(rowId ?? "") ?? 0;
    let place = last;
    for (let each = last; each >= 0 && each > last - PAGE; each -= 1) {
      const match = await matchAt(from, each, signal);
      const row = match && order.get(match.itemId);
      if (row === null || row === undefined || row < first) break;
      place = each;
    }
    return place;
  };

  const search = async (words: string) => {
    const signal = start();
    if (words.trim() === "") {
      setFound(null);
      setCurrent(null);
      shown.current = null;
      paint(false);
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
      paint(false);
      if (place !== null) await show(answer, place, signal);
    } catch {
      // Hide the count after a failed search. Enter retries it.
      if (!signal.aborted) setFound(null);
    }
  };

  const onQuery = (words: string) => {
    setQuery(words);
    clearTimeout(typing.current);
    typing.current = setTimeout(() => void search(words), TYPING_MS);
  };

  const step = (previous: boolean) => {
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
    show(found, next, start()).catch(() => {});
  };

  /** Use the chat selection when Find opens if it fits on one line and is at most 100 characters. */
  const openBar = useCallback(() => {
    const selection = document.getSelection();
    const scroller = scrollRef.current;
    const inChat = selection?.anchorNode && scroller?.contains(selection.anchorNode);
    const picked = inChat ? selection.toString() : "";
    const words = picked.length <= 100 && !picked.includes("\n") ? picked.trim() : "";
    returnTo.current ??= document.activeElement;
    // Focus the field during the tap so the phone opens its keyboard.
    flushSync(() => {
      setOpen(true);
      if (words !== "") setQuery(words);
    });
    fieldRef.current?.focus();
    fieldRef.current?.select();
  }, [scrollRef]);

  const close = () => {
    start();
    clearTimeout(typing.current);
    setOpen(false);
    setFound(null);
    setCurrent(null);
    shown.current = null;
    const back = returnTo.current;
    returnTo.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  };

  // Repeat the last search when Find reopens to include any new rows.
  const searchOnOpen = useEffectEvent(() => {
    if (query !== "") void search(query);
  });
  useEffect(() => {
    if (!open) return;
    searchOnOpen();
    const scroller = scrollRef.current;
    const layer = layerRef.current;
    if (!scroller || !layer) return;
    const again = () => void paint(false);
    // Redraw as rows arrive, grow, expand, or change width, and as code scrolls sideways.
    const changes = new MutationObserver((records) => {
      if (records.some(({ target }) => target !== layer)) again();
    });
    changes.observe(scroller, { childList: true, characterData: true, subtree: true });
    const sizes = new ResizeObserver(again);
    for (const content of scroller.children) sizes.observe(content);
    const onScroll = ({ target }: Event) => {
      if (target !== scroller) again();
    };
    scroller.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      changes.disconnect();
      sizes.disconnect();
      scroller.removeEventListener("scroll", onScroll, { capture: true });
      layer.replaceChildren();
    };
  }, [open, scrollRef]);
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
    scroller.style.paddingTop = `${room}px`;
    scroller.scrollTop += room;
    return () => {
      scroller.style.paddingTop = "";
      scroller.scrollTop -= room;
    };
  }, [open, scrollRef]);

  // Handle the code view's F3 and Ctrl/Cmd+G shortcuts anywhere in the chat.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const page = scrollRef.current?.parentElement;
    const { target } = event;
    if (event.defaultPrevented || !(target instanceof Element)) return;
    if (target !== document.body && !page?.contains(target)) return;
    const again = event.code === "KeyG" && (event.ctrlKey || event.metaKey) && !event.altKey;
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
  const count =
    found === null || query === ""
      ? ""
      : total === 0
        ? "No matches"
        : `${current === null ? 0 : current + 1} of ${total}`;
  return {
    open,
    openBar,
    close,
    query,
    onQuery,
    step,
    count,
    canFind: total > 0,
    fieldRef,
    barRef,
    layerRef,
  };
}
