import { FOLLOW_REPLIES_NOTICE } from "@nido/core/setting-choices";
import { toast } from "@nido/ui";
import { useEffect, useRef, type RefObject } from "react";
import { useSettings } from "@/settings/settings-context";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";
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

/** The chat whose panel was clicked or focused last. A click on plain text may focus nothing. */
let lastUsed: HTMLElement | null = null;

// In narrow windows, side panel dialogs have no `data-panel`.
const panelOf = (scroller: HTMLElement) =>
  scroller.closest("[data-panel]") ?? scroller.closest('[role="tabpanel"]');

/** The chat used last, or else the main panel's. A maximized panel hides the others. */
function toggleForLastUsed() {
  const shown = [...openChats].filter(([scroller]) => !scroller.closest("[hidden]"));
  const [, toggle] =
    shown.find(([scroller]) => scroller === lastUsed) ??
    shown.find(([scroller]) => !scroller.closest("[data-held-page]")) ??
    shown[0] ??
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
    const use = (target: EventTarget | null) => {
      if (target instanceof Node && panelOf(scroller)?.contains(target)) lastUsed = scroller;
    };
    const onUse = (event: Event) => use(event.target);
    // The message box can take the focus before this listens.
    use(document.activeElement);
    document.addEventListener("pointerdown", onUse, true);
    document.addEventListener("focusin", onUse);
    return () => {
      document.removeEventListener("pointerdown", onUse, true);
      document.removeEventListener("focusin", onUse);
      if (lastUsed === scroller) lastUsed = null;
    };
  }, [scrollRef]);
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
    "chats.toggleFollowReplies": () => toggleForLastUsed()?.(),
  });
}
