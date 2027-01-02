import {
  onScreenKeyboardFullHeight,
  useOnScreenKeyboardFullHeight,
  useOnScreenKeyboardHeight,
} from "@nido/ui";
import type { Editor } from "@tiptap/react";
import { useCallback, useEffect, useState } from "react";
import { PHONE_BAR_HEIGHT } from "./phone-bar";
import { KEEP_FREE } from "./PhoneMenu";

/** How long to wait for the keyboard to return, in milliseconds. */
const RETURN_WAIT = 700;

/**
 * `returning`: Keep the closing panel in place until the keyboard covers it or the wait expires.
 */
type Phase = { name: "closed" | "open" | "returning"; height: number };

const CLOSED: Phase = { name: "closed", height: 0 };

/** Show or hide the keyboard without moving the cursor or taking focus from the editor. */
function setKeyboard(editor: Editor, wanted: boolean) {
  const page = editor.view.dom;
  if (wanted) page.removeAttribute("inputmode");
  else page.setAttribute("inputmode", "none");
  page.focus({ preventScroll: true });
}

/** Keys that close the panel, including Escape. */
const types = ({ key, ctrlKey, metaKey, altKey }: KeyboardEvent) =>
  !ctrlKey &&
  !metaKey &&
  !altKey &&
  (key.length === 1 || ["Enter", "Backspace", "Delete", "Escape"].includes(key));

/**
 * Replace the keyboard with a panel of the same height. Tapping the page or typing brings the
 * keyboard back.
 */
export function usePhoneBlockPanel(editor: Editor) {
  const [phase, setPhase] = useState(CLOSED);
  const covered = useOnScreenKeyboardHeight();
  const full = useOnScreenKeyboardFullHeight();
  if (phase.name === "returning" && full >= phase.height) setPhase(CLOSED);

  /** Return false if there's no keyboard height to use for the panel. */
  const show = useCallback(() => {
    const height = onScreenKeyboardFullHeight() || phase.height;
    if (height === 0) return false;
    setPhase({ name: "open", height });
    setKeyboard(editor, false);
    return true;
  }, [editor, phase.height]);

  const open = phase.name === "open";
  /** Bring the keyboard back before removing the panel. */
  const close = useCallback(() => {
    if (!open) return;
    setPhase((now) => (now.name === "open" ? { ...now, name: "returning" } : now));
    setKeyboard(editor, true);
  }, [editor, open]);

  /** Remove the panel immediately and allow the keyboard to open again. */
  const drop = useCallback(() => {
    setPhase(CLOSED);
    if (!editor.isDestroyed) editor.view.dom.removeAttribute("inputmode");
  }, [editor]);

  useEffect(() => {
    if (phase.name !== "returning") return;
    const timer = setTimeout(() => setPhase(CLOSED), RETURN_WAIT);
    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (!open) return;
    const page = editor.view.dom;
    const key = (event: KeyboardEvent) => {
      if (types(event)) close();
    };
    // Listen for a click so scrolling the page leaves the panel open.
    page.addEventListener("click", close);
    page.addEventListener("beforeinput", close);
    page.addEventListener("keydown", key);
    return () => {
      page.removeEventListener("click", close);
      page.removeEventListener("beforeinput", close);
      page.removeEventListener("keydown", key);
    };
  }, [editor, open, close]);

  // Subtract the height the browser has already taken out of the viewport. That space becomes
  // available as the keyboard closes.
  const taken = full - covered;
  const most = window.innerHeight - PHONE_BAR_HEIGHT - KEEP_FREE;
  return {
    phase: phase.name,
    /** Height available to the panel now. */
    height: Math.max(0, Math.min(phase.height - taken, most)),
    /** Space to reserve for the panel once the keyboard closes. */
    room: phase.height,
    show,
    close,
    drop,
  };
}
