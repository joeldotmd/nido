import { toast } from "@nido/ui";
import { saveErrorMessage, saveSettings } from "@/settings/settings-api";
import { useSettings } from "@/settings/settings-context";
import { settingsSaveBlock } from "@/settings/settings-status";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";

const KEY = "chats.conversation.followReplies";

/** Whether chats follow a growing reply, which a shortcut turns on and off. */
export function useFollowSetting(): boolean {
  const settings = useSettings();
  const on = settings.snapshot?.values[KEY] ?? true;
  useCommandShortcuts({
    "chats.toggleFollowReplies": () => {
      if (settingsSaveBlock(settings)) return;
      saveSettings({ [KEY]: !on }).then(
        // One id, so pressing again replaces the notice.
        () => toast.add({ id: KEY, title: `Automatic scrolling ${on ? "off" : "on"}` }),
        (error: unknown) => toast.add({ id: KEY, type: "error", title: saveErrorMessage(error) }),
      );
    },
  });
  return on;
}
