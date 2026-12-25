import { useCallback } from "react";
import { newChatLink } from "@/routes/chat-address";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";
import { useOpenInWorkspace } from "../nido/open-item";
import { NEW_CHAT_TAB_KEY, useWorkspace } from "../nido/workspace-context";

/**
 * Opens a new chat in a new tab, in the folder the Explorer has open now. If a New chat tab is
 * already open, it comes up instead.
 */
export function useNewChat(): () => void {
  const { nestParam, explorerFolder } = useWorkspace();
  const openInWorkspace = useOpenInWorkspace();
  return useCallback(
    () =>
      openInWorkspace({ id: NEW_CHAT_TAB_KEY }, newChatLink(nestParam, explorerFolder()), {
        newTab: true,
      }),
    [explorerFolder, nestParam, openInWorkspace],
  );
}

/** Ctrl+N, or ⌘N on a Mac, opens a new chat from anywhere in Nido, in an app window. */
export function NewChatShortcut() {
  const newChat = useNewChat();
  useCommandShortcuts({ "chats.new": () => newChat() });
  return null;
}
