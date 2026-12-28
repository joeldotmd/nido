import { nextMode } from "@nido/chats/client";
import type { AgentMode } from "@nido/chats/contract";
import { useState, type RefObject } from "react";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";

/**
 * Keep the usual Shift+Tab focus behavior outside the message field and when every
 * other mode requires approval, even if the user has already granted it.
 * Return text for the screen reader status only while the current mode matches
 * the last one chosen with Shift+Tab.
 */
export function useNextMode(
  boxRef: RefObject<HTMLTextAreaElement | null>,
  modes: readonly AgentMode[],
  mode: AgentMode | null,
  onChange: (mode: AgentMode) => void,
): string {
  const [changedTo, setChangedTo] = useState<string | null>(null);
  useCommandShortcuts({
    "chats.nextMode": (event) => {
      const next = nextMode(modes, mode);
      if (event.target !== boxRef.current || next === null) return false;
      onChange(next);
      setChangedTo(next.id);
    },
  });
  return mode !== null && mode.id === changedTo ? `Mode, ${mode.name}` : "";
}
