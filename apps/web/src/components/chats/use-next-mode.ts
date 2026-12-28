import { nextMode } from "@nido/chats/client";
import type { AgentMode } from "@nido/chats/contract";
import type { RefObject } from "react";
import { useCommandShortcuts } from "../nido/keyboard-shortcuts";

/**
 * Keep the usual Shift+Tab focus behavior outside the message field and when every
 * other mode requires approval, even if the user has already granted it.
 */
export function useNextMode(
  boxRef: RefObject<HTMLTextAreaElement | null>,
  modes: readonly AgentMode[],
  mode: AgentMode | null,
  onChange: (mode: AgentMode) => void,
) {
  useCommandShortcuts({
    "chats.nextMode": (event) => {
      const next = nextMode(modes, mode);
      if (event.target !== boxRef.current || next === null) return false;
      onChange(next);
    },
  });
}
