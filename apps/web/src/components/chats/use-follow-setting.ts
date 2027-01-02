import { FOLLOW_REPLIES_NOTICE } from "@nido/core/setting-choices";
import { toast } from "@nido/ui";
import { useEffect, useRef, type RefObject } from "react";
import { useSettings } from "@/settings/settings-context";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";
import { heldPageOf } from "../nido/source-search";
import { useSettingChoice } from "../settings/use-setting-choice";

const KEY = "chats.conversation.followReplies";

/** Whether chats follow a growing reply, and the change of it that a shortcut makes. */
export function useFollowSetting() {
  const saved = useSettings().snapshot?.values[KEY];
  // A shortcut's choice counts at once, so a second press before it's saved turns it back.
  const { shown, choose, block, error } = useSettingChoice(KEY, saved);
  useEffect(() => {
    if (error !== null) toast.add({ id: KEY, type: "error", title: error });
  }, [error]);
  return { follows: shown ?? true, choose, blocked: block !== null };
}

/** What the shortcut does in each open chat, by the chat's scroller. */
const openChats = new Map<HTMLElement, () => void>();

/** The chat in the panel that has the focus, or else the main panel's. */
function toggleFor(from: Element | null) {
  const heldPage = heldPageOf(from);
  const chats = [...openChats];
  const [, toggle] =
    chats.find(([scroller]) => heldPage?.contains(scroller)) ??
    chats.find(([scroller]) => !heldPageOf(scroller)) ??
    chats[0] ??
    [];
  return toggle;
}

/**
 * Turns following on or off by shortcut. `onTurnedOn` runs once `follows` is on because of it, and
 * only in the chat the reader is in.
 */
export function useFollowShortcut(
  scrollRef: RefObject<HTMLElement | null>,
  { follows, choose, blocked }: ReturnType<typeof useFollowSetting>,
  onTurnedOn: () => void,
) {
  const pressed = useRef(false);
  useEffect(() => {
    if (follows && pressed.current) onTurnedOn();
    pressed.current = false;
  }, [follows, onTurnedOn]);
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    openChats.set(scroller, () => {
      if (blocked) return;
      const on = !follows;
      pressed.current = on;
      void choose(on).then((done) => {
        // One id, so pressing again replaces the notice.
        if (done) toast.add({ id: KEY, title: FOLLOW_REPLIES_NOTICE[on ? "on" : "off"] });
      });
    });
    return () => void openChats.delete(scroller);
  });
  // With two chats open, only the first one gets the key.
  useCommandShortcuts({
    "chats.toggleFollowReplies": () => toggleFor(document.activeElement)?.(),
  });
}
