import {
  createContext,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { changedItems, pageAt, type ChangedItem } from "../client";
import type { TurnRecord } from "../contract";
import { ItemCard, ItemLinks } from "./ItemParts";

type Turn = Pick<TurnRecord, "id" | "files">;
const keyOf = (turnId: string, path: string) => `${turnId} ${pageAt(path)}`;

const Shown = createContext<readonly string[]>([]);
const Show = createContext<(key: string) => () => void>(() => () => {});
const TextTurn = createContext<{ id: string; pages: ReadonlyMap<string, ChangedItem> } | null>(
  null,
);

/**
 * Keeps which cards the text of each reply shows, so `ChangedItems` doesn't show them again below
 * it. A card in text that's folded away isn't shown.
 */
export function TextCards({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<readonly string[]>([]);
  const show = useCallback((key: string) => {
    setShown((was) => [...was, key]);
    return () =>
      setShown((was) => {
        const gone = was.indexOf(key);
        return was.filter((_, index) => index !== gone);
      });
  }, []);
  return (
    <Show value={show}>
      <Shown value={shown}>{children}</Shown>
    </Show>
  );
}

/** Text of `turn`'s reply, whose cards also show the lines the reply changed. */
export function TurnText({ turn, children }: { turn: Turn | undefined; children: ReactNode }) {
  const places = use(ItemLinks)?.places ?? null;
  const id = turn?.id;
  const files = turn?.files;
  const value = useMemo(() => {
    if (id === undefined || files === undefined) return null;
    const { pages } = changedItems(files, places);
    return { id, pages: new Map(pages.map((page) => [page.path ?? "", page])) };
  }, [id, files, places]);
  return <TextTurn value={value}>{children}</TextTurn>;
}

/** The card of a link alone on its line. `now` is where its item is, when it moved from `path`. */
export function TextCard({ path, now, hash }: { path: string; now: string; hash: string }) {
  const turn = use(TextTurn);
  const show = use(Show);
  const key = turn && keyOf(turn.id, now);
  const oldKey = turn && now !== path ? keyOf(turn.id, path) : null;
  // Before the browser paints, so a card below never shows first and then goes away.
  useLayoutEffect(() => (key === null ? undefined : show(key)), [key, show]);
  useLayoutEffect(() => (oldKey === null ? undefined : show(oldKey)), [oldKey, show]);
  return (
    <ItemCard
      path={path}
      hash={hash}
      lines={turn?.pages.get(pageAt(now)) ?? turn?.pages.get(pageAt(path))}
    />
  );
}

/** Whether the text of a turn's reply shows a card for the item at `path`. */
export function useInText(turnId: string) {
  const shown = use(Shown);
  return (path: string | null) => path !== null && shown.includes(keyOf(turnId, path));
}
