import { FOLLOW_REPLIES_NOTICE } from "@nido/core/setting-choices";
import { toast } from "@nido/ui";
import { useEffect, useRef } from "react";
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

/** Turns following on or off by shortcut. `onTurnedOn` runs once `follows` is on because of it. */
export function useFollowShortcut(
  { follows, choose, blocked }: ReturnType<typeof useFollowSetting>,
  onTurnedOn: () => void,
) {
  const pressed = useRef(false);
  useEffect(() => {
    if (follows && pressed.current) onTurnedOn();
    pressed.current = false;
  }, [follows, onTurnedOn]);
  useCommandShortcuts({
    "chats.toggleFollowReplies": () => {
      if (blocked) return;
      const on = !follows;
      pressed.current = on;
      void choose(on).then((done) => {
        // One id, so pressing again replaces the notice.
        if (done) toast.add({ id: KEY, title: FOLLOW_REPLIES_NOTICE[on ? "on" : "off"] });
      });
    },
  });
}
