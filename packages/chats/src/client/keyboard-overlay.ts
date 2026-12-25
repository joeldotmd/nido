/** The part of Chromium's VirtualKeyboard API the message box uses. */
export interface OverlayKeyboard extends EventTarget {
  overlaysContent: boolean;
  readonly boundingRect: { readonly height: number };
}

/** Whether `value` is a VirtualKeyboard with the parts the message box uses. */
function isOverlayKeyboard(value: unknown): value is OverlayKeyboard {
  return value instanceof EventTarget && "overlaysContent" in value && "boundingRect" in value;
}

/** The phone keyboard's VirtualKeyboard, where the browser has the API (Chromium); else undefined. */
export function overlayKeyboard(): OverlayKeyboard | undefined {
  if (typeof navigator === "undefined" || !("virtualKeyboard" in navigator)) return undefined;
  const keyboard = navigator.virtualKeyboard;
  return isOverlayKeyboard(keyboard) ? keyboard : undefined;
}

/**
 * While the field has focus, let the phone keyboard cover the page instead of the browser pushing
 * the page up. Report its height through `onHeight` to position the field above it. Use
 * `geometrychange` to reset the height however the keyboard closes, including a tap outside the
 * field, Back or the keyboard's hide key. If `keyboard` is undefined, this does nothing.
 *
 * On blur, report zero immediately but keep the overlay until the keyboard closes. Disabling it
 * early can leave the browser with a stale height and a gap below the field. If focus moves to
 * another typing field, disable the overlay immediately so the browser handles the still-open
 * keyboard for that field.
 */
export function keyboardOverlay(
  keyboard: OverlayKeyboard | undefined,
  onHeight: (height: number) => void,
) {
  let focused = false;
  let on = false;
  let height = 0;

  const report = (next: number) => {
    if (next === height) return;
    height = next;
    onHeight(next);
  };
  const off = () => {
    if (!keyboard || !on) return;
    on = false;
    keyboard.removeEventListener("geometrychange", changed);
    keyboard.overlaysContent = false;
  };
  function changed() {
    if (!keyboard) return;
    const next = Math.max(0, keyboard.boundingRect.height);
    if (focused) report(next);
    else if (next === 0) off();
  }

  return {
    /** The field got focus. */
    focus() {
      focused = true;
      if (!keyboard) return;
      if (!on) {
        on = true;
        keyboard.addEventListener("geometrychange", changed);
        keyboard.overlaysContent = true;
      }
      // The keyboard may already be open: still closing, or open for the field the focus came from.
      report(Math.max(0, keyboard.boundingRect.height));
    },
    /** The field lost focus; `toField` says whether it went to another field that takes typing. */
    blur(toField: boolean) {
      focused = false;
      // The field goes back down now, while the keyboard slides away.
      report(0);
      if (toField || !keyboard || keyboard.boundingRect.height === 0) off();
    },
    /** The field is going away. */
    dispose() {
      focused = false;
      off();
    },
  };
}
